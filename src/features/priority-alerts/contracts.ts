import { z } from "zod";
import type { DirectoryActor } from "../directory/contracts";
import { directoryActorScope } from "../../lib/counts/queryKeys";

export const PRIORITY_ALERT_PAGE_SIZE = 20;
export const PRIORITY_ALERT_QUERY_ROOT = "contractor-priority-alerts";
export const priorityAlertsKey = (actor: DirectoryActor | null, cursor: string | null = null) =>
  [PRIORITY_ALERT_QUERY_ROOT, directoryActorScope(actor), cursor] as const;
export const priorityAlertActorAllowed = (actor: DirectoryActor | null) =>
  Boolean(actor?.id && actor.active === true && actor.role === "contractor");

export const priorityAlertTimestamp = z.iso.datetime({ offset: true });
export const priorityAlertWorkOrderId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/);
export const priorityAlertSchema = z.object({
  id: z.uuid(),
  workOrderId: priorityAlertWorkOrderId,
  workOrderNumber: priorityAlertWorkOrderId,
  storeNumber: z.string().max(100).nullable(),
  previousPriority: z.enum(["p2", "p3", "p4", "p5"]),
  newPriority: z.literal("p1"),
  receivedAt: priorityAlertTimestamp,
  responseDueAt: priorityAlertTimestamp.nullable(),
  resolutionDueAt: priorityAlertTimestamp.nullable(),
}).strict();
export type PriorityAlert = z.infer<typeof priorityAlertSchema>;
export const priorityAlertsPageSchema = z.object({
  items: z.array(priorityAlertSchema).max(PRIORITY_ALERT_PAGE_SIZE),
  hasMore: z.boolean(),
  nextCursor: z.string().regex(/^[A-Za-z0-9_-]{1,1024}$/).nullable(),
}).strict().refine(page => page.hasMore === (page.nextCursor !== null))
  .refine(page => new Set(page.items.map(item => item.id)).size === page.items.length);
export type PriorityAlertsPage = z.infer<typeof priorityAlertsPageSchema>;
