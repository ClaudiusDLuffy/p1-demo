import { createApiMethodBoundary } from "../../../lib/server/apiMethodBoundary";
import { createRequestContext } from "../../../lib/observability/requestContext";
import { runRequestOperation } from "../../../lib/server/requestOperation";
import { errorResponse, finalizeApiResponse } from "../../../lib/errors/httpBoundary";
import { readContractorPriorityAlerts } from "../../../lib/server/contractorPriorityAlerts";

const boundary = createApiMethodBoundary("/api/contractor-priority-alerts", ["GET"]);
export const POST = boundary.methodNotAllowed;
export const PUT = boundary.methodNotAllowed;
export const PATCH = boundary.methodNotAllowed;
export const DELETE = boundary.methodNotAllowed;
export const OPTIONS = boundary.OPTIONS;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const context = createRequestContext(request, "/api/contractor-priority-alerts");
  try {
    return await runRequestOperation(context, async () => finalizeApiResponse(
      Response.json(await readContractorPriorityAlerts(request), { headers: { "Cache-Control": "no-store" } }), context));
  } catch (error) { return errorResponse(error, context); }
}
