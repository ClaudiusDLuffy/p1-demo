import { supabase } from "../../lib/supabase/client";
import { apiFetch } from "../../lib/errors/apiFetch";
import { AppError } from "../../lib/errors/AppError";
import { readBoundedBody } from "../../lib/http/boundedBody";
import { priorityAlertsPageSchema } from "./contracts";

export async function loadPriorityAlerts(actorId: string, cursor: string | null, signal: AbortSignal) {
  signal.throwIfAborted();
  const session = await supabase().auth.getSession();
  if (session.error || !session.data.session || session.data.session.user.id !== actorId) throw new AppError("AUTH_REQUIRED");
  if (cursor !== null && !/^[A-Za-z0-9_-]{1,1024}$/.test(cursor)) throw new AppError("INVALID_CURSOR");
  const response = await apiFetch(`/api/contractor-priority-alerts${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, {
    cache: "no-store", headers: { Authorization: `Bearer ${session.data.session.access_token}` }, signal,
  });
  const raw: unknown = JSON.parse(await readBoundedBody(response.body, { maximum: 64 * 1024, timeoutMs: 10_000, signal }));
  const parsed = priorityAlertsPageSchema.safeParse(raw);
  if (!parsed.success) throw new AppError("PROVIDER_UNAVAILABLE");
  signal.throwIfAborted();
  return parsed.data;
}
