import { handleShareGet } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
	const { code } = await params;
	return handleShareGet(code);
}
