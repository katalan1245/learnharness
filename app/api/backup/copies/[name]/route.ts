import { handleBackupCopyDownload } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET: download one backup copy. */
export async function GET(request: Request, context: { params: Promise<{ name: string }> }) {
	return handleBackupCopyDownload(request, (await context.params).name);
}
