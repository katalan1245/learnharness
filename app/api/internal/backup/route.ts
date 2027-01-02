/**
 * POST /api/internal/backup — asked by the accounts front door just before
 * it pauses an idle account's process (src/frontdoor/children.ts): make a
 * copy now unless one is less than 6 hours old. Signed-in only, like every
 * API route; the front door never forwards this path from outside.
 */
import { handlePauseBackup } from "@/src/server";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
	return handlePauseBackup(request);
}
