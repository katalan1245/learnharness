/**
 * POST /api/internal/groups/<action> — asked only by the accounts front door
 * for study groups (src/server/group-bridge.ts). The front door never
 * forwards /api/internal from outside.
 */
import { handleGroupBridge } from "@/src/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
	const { action } = await params;
	return handleGroupBridge(action, request);
}
