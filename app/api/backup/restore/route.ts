import { handleBackupRestore } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Outside Proxy (see proxy.ts): backups exceed its body clone limit, so the
// handler applies the cloud request policy itself before reading the body.
export function PUT(request: Request) {
	return handleBackupRestore(request);
}
export const POST = PUT;
