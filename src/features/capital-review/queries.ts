"use client";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { supabase } from "../../lib/supabase/client";
import { directoryScopeKey } from "../directory/contracts";
import { useDirectoryActor } from "../directory/queries";
import { canReviewCapital, capitalContextSchema, capitalInboxSchema, capitalReviewError, CapitalReviewError, type CapitalCursor } from "./contracts";
export const CAPITAL_REVIEW_KEY = ["capital-review"] as const;
export function useCapitalReviewContext(workOrderId: string, requestId?: string) {
  const actor = useDirectoryActor();
  const allowed = Boolean(workOrderId && actor?.id && actor.active && (actor.role === "contractor" || canReviewCapital(actor)));
  const query = useQuery({ queryKey: [...CAPITAL_REVIEW_KEY, directoryScopeKey(actor), "context", workOrderId, requestId || "", allowed],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase().rpc("get_capital_review_context_v1", { p_work_order_id: workOrderId, ...(requestId ? { p_request_id: requestId } : {}) }).abortSignal(signal);
      if (error) throw capitalReviewError(error);
      const parsed = capitalContextSchema.safeParse(data);
      if (!parsed.success || parsed.data.workOrderId !== workOrderId || parsed.data.actorId !== actor?.id
        || parsed.data.actorKind !== (actor.role === "contractor" ? "contractor" : "staff")
        || (requestId && (parsed.data.requests.length !== 1 || parsed.data.requests[0].id !== requestId))) {
        throw new CapitalReviewError("The current request could not be loaded. Refresh to retry.");
      }
      return parsed.data;
    }, enabled: allowed, retry: false, staleTime: 0, gcTime: 60_000, refetchInterval: 15_000 });
  return { ...query, data: allowed && !query.isError ? query.data : undefined, allowed };
}
export function useCapitalReviewAlerts(cursor: CapitalCursor | null = null, inbox = false) {
  const actor = useDirectoryActor(); const allowed = canReviewCapital(actor);
  return useQuery({ queryKey: [...CAPITAL_REVIEW_KEY, directoryScopeKey(actor), inbox ? "inbox" : "count", cursor, allowed],
    queryFn: async ({ signal }) => {
      if (inbox) {
        const { data, error } = await supabase().rpc("list_capital_review_inbox_v1", { p_limit: 20, ...(cursor ? { p_cursor: cursor } : {}) }).abortSignal(signal);
        if (error) throw capitalReviewError(error);
        return capitalInboxSchema.parse(data);
      }
      const { data, error } = await supabase().rpc("get_capital_review_alert_count_v1", {}).abortSignal(signal);
      if (error) throw capitalReviewError(error);
      return z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).parse(data);
    }, enabled: allowed, retry: false, staleTime: 0, gcTime: 60_000, refetchInterval: 15_000 });
}
