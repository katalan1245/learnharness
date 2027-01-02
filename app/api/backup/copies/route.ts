import { handleBackupCopies } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET: the server's backup copies and last run. POST: back up now. */
export function GET(request: Request) {
	return handleBackupCopies(request);
}
export const POST = GET;
