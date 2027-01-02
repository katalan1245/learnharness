import { handleBackupCopyRestore } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST: replace everything with this copy; a before-restore copy is saved first. */
export async function POST(request: Request, context: { params: Promise<{ name: string }> }) {
	return handleBackupCopyRestore(request, (await context.params).name);
}
