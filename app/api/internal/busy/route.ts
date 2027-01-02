/**
 * GET /api/internal/busy — asked by the accounts front door before it pauses
 * an idle account's process (src/frontdoor/children.ts): is a lesson turn,
 * background job, plugin worker or extraction still running here? Signed-in
 * only, like every API route; the front door never forwards this path from
 * outside.
 */
import { activityFeed, runningTurnChatIds } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET() {
	const feed = activityFeed();
	const busy = runningTurnChatIds().length > 0 || feed.jobs.length > 0 || feed.pluginWorkers.length > 0 || feed.extractions.length > 0;
	return Response.json({ busy }, { headers: { "Cache-Control": "no-store" } });
}
