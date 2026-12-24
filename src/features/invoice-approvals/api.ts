import { supabase } from "../../lib/supabase/client";
import { createClient } from "@supabase/supabase-js";
import type { PrivateObjectDatabase } from "../../lib/privateObjectContracts";
import { getPublicSupabaseConfig } from "../../lib/config/public";
import { AppError } from "../../lib/errors/AppError";
import { readInvoiceApprovals, type ApprovalReadPorts } from "./data";
import { APPROVAL_EVENT_PAGE_SIZE } from "./contracts";

export async function loadInvoiceApprovals(actorId: string, ids: readonly string[], signal: AbortSignal, batchId?: string) {
  let reader: ReturnType<typeof supabase> | null = null;
  const client = () => {
    if (!reader) throw new AppError("AUTH_REQUIRED");
    return reader;
  };
  const ports: ApprovalReadPorts = {
    session: async () => {
      const browser = supabase();
      const session = await browser.auth.getSession();
      if (session.error) throw new AppError("AUTH_REQUIRED");
      const userId = session.data.session?.user.id || null;
      if (userId?.toLowerCase() === actorId.toLowerCase() && session.data.session) {
        const verified = await browser.auth.getUser(session.data.session.access_token);
        if (verified.error || verified.data.user?.id.toLowerCase() !== userId.toLowerCase()) throw new AppError("AUTH_REQUIRED");
        signal.throwIfAborted();
        const config = getPublicSupabaseConfig();
        // Pin all reads to this caller's JWT. A later browser sign-in cannot
        // mix another actor's rows into the in-flight approval result/cache.
        reader = createClient<PrivateObjectDatabase>(config.url, config.publishableKey, {
          global: { headers: { Authorization: `Bearer ${session.data.session.access_token}` } },
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        });
      }
      return { userId };
    },
    staff: abort => client().rpc("is_staff").retry(false).abortSignal(abort),
    invoices: (requested, abort) => client().from("invoices").select("id,work_order_id,invoice_type,state,deleted_at")
      .in("id", requested).eq("invoice_type", "contractor").is("deleted_at", null).range(0, requested.length - 1).retry(false).abortSignal(abort),
    batch: (id, abort) => client().from("controller_invoice_export_batches").select("id,created_at").eq("id", id).range(0, 0).retry(false).abortSignal(abort),
    members: (id, requested, abort) => client().from("controller_invoice_export_items").select("batch_id,invoice_id")
      .eq("batch_id", id).in("invoice_id", requested).range(0, requested.length - 1).retry(false).abortSignal(abort),
    events: ({ invoiceIds, workOrderIds, before, offset }, abort) => {
      let query = client().from("activities").select("id,work_order_id,event_key,event_data,created_at,author_name,entered_by_role,deleted_at")
        .in("work_order_id", workOrderIds).in("event_data->>invoiceId", invoiceIds)
        .in("event_key", ["invoice_approved", "invoice_rejection_retracted"])
        .in("entered_by_role", ["manager", "dispatcher", "back_office"]).is("deleted_at", null);
      if (before) query = query.lte("created_at", before);
      return query.order("created_at", { ascending: false }).order("id", { ascending: false })
        .range(offset, offset + APPROVAL_EVENT_PAGE_SIZE - 1).retry(false).abortSignal(abort);
    },
  };
  return readInvoiceApprovals(ports, actorId, ids, signal, batchId);
}
