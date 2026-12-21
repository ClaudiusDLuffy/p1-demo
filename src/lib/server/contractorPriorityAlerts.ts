import "server-only";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { AppError } from "../errors/AppError";
import { getServerPublicSupabaseConfig } from "../config/server/supabase";
import { createServerClient } from "../supabase/server";
import type { Database, Json } from "../supabase/database.types";
import { PRIORITY_ALERT_PAGE_SIZE } from "../../features/priority-alerts/contracts";
import { parsePriorityAlertCursor, priorityAlertEventSchema, priorityAlertProfileSchema, priorityAlertScopeSchema,
  priorityAlertWorkOrderSchema, PRIORITY_ALERT_OPERATIONAL_STATUSES, projectPriorityAlerts } from "../../features/priority-alerts/data";

// Existing deployed RPC (0056/0158), absent from the legacy generated type.
type PriorityAlertDatabase = Database & { public: { Functions: {
  get_my_contractor_scope: { Args: Record<string, never>; Returns: Json };
} } };

export async function readContractorPriorityAlerts(request: Request) {
  const url = new URL(request.url);
  if ([...url.searchParams.keys()].some(key => key !== "cursor") || url.searchParams.getAll("cursor").length > 1) {
    throw new AppError("INVALID_REQUEST");
  }
  const cursor = parsePriorityAlertCursor(url.searchParams.get("cursor"));
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) throw new AppError("AUTH_REQUIRED");
  const configuration = getServerPublicSupabaseConfig();
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]);
  const actor = createClient<PriorityAlertDatabase>(configuration.url, configuration.publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` }, fetch: (input, init) => fetch(input, { ...init, signal }) },
  });
  const identity = await actor.auth.getUser(token);
  if (identity.error || !identity.data.user) throw new AppError("AUTH_REQUIRED");
  const profileResult = await actor.from("profiles").select("id,role,active").eq("id", identity.data.user.id).maybeSingle();
  if (profileResult.error) throw new AppError("PROVIDER_UNAVAILABLE");
  const profile = priorityAlertProfileSchema.safeParse(profileResult.data);
  if (!profile.success || profile.data.id !== identity.data.user.id) throw new AppError("FORBIDDEN");
  const scopeResult = await actor.rpc("get_my_contractor_scope");
  if (scopeResult.error) throw new AppError("PROVIDER_UNAVAILABLE");
  const scope = priorityAlertScopeSchema.safeParse(scopeResult.data);
  if (!scope.success) throw new AppError("FORBIDDEN");

  const service = createServerClient({ fetch: (input, init) => fetch(input, { ...init, signal }) });
  // Filter company + current assignment BEFORE the bounded page. No global
  // receipt scan, private Realtime publication, new writes, or new migration.
  let query = service.from("email_priority_escalation_events").select(`
    id,work_order_id,external_work_order_id,previous_priority,reported_priority,outcome,source_received_at,created_at,activity_id,
    work_order:work_orders!email_priority_escalation_work_order_fkey!inner(id),
    activity:activities!email_priority_escalation_activity_fkey!inner(id,work_order_id,event_key,workflow_cycle,contractor_assignment_version,created_at,deleted_at)
  `).eq("outcome", "escalated").eq("reported_priority", "p1")
    .eq("work_order.contractor_id", scope.data.contractorAccountId).eq("work_order.priority", "p1")
    .is("work_order.deleted_at", null).in("work_order.status", [...PRIORITY_ALERT_OPERATIONAL_STATUSES])
    .eq("activity.event_key", "work_order_priority_escalated").is("activity.deleted_at", null);
  if (scope.data.organizationId !== null && scope.data.accessLevel !== "company_admin" && !scope.data.canLeadTeam) {
    query = query.eq("work_order.assigned_technician_profile_id", profile.data.id);
  }
  if (cursor) query = query.or(`created_at.lt.${cursor.at},and(created_at.eq.${cursor.at},id.lt.${cursor.id})`);
  const result = await query.order("created_at", { ascending: false }).order("id", { ascending: false })
    .limit(PRIORITY_ALERT_PAGE_SIZE + 1);
  if (result.error) throw new AppError("PROVIDER_UNAVAILABLE");
  const events = z.array(priorityAlertEventSchema).max(PRIORITY_ALERT_PAGE_SIZE + 1).safeParse(result.data);
  if (!events.success) throw new AppError("PROVIDER_UNAVAILABLE");
  if (!events.data.length) return { items: [], hasMore: false, nextCursor: null };

  // A second, CURRENT actor-RLS read rejects former contractors, revoked
  // memberships, unauthorized team members, reopened cycles, and races since
  // the service-side prefilter. Never expose a service row without this read.
  const workOrders = await actor.from("work_orders").select(`id,contractor_id,priority,status,functional_status,deleted_at,
    workflow_cycle,contractor_assignment_version,contractor_assignment_started_at,store_number,response_breach_at,resolution_breach_at`)
    .in("id", [...new Set(events.data.map(event => event.work_order_id))])
    .eq("contractor_id", scope.data.contractorAccountId).is("deleted_at", null).limit(PRIORITY_ALERT_PAGE_SIZE + 1);
  if (workOrders.error) throw new AppError("PROVIDER_UNAVAILABLE");
  const authorized = z.array(priorityAlertWorkOrderSchema).max(PRIORITY_ALERT_PAGE_SIZE + 1).safeParse(workOrders.data);
  if (!authorized.success) throw new AppError("PROVIDER_UNAVAILABLE");
  signal.throwIfAborted();
  return projectPriorityAlerts(events.data, authorized.data, scope.data);
}
