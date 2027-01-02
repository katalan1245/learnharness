import { handleExamChange, handleExamGet } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
	return handleExamGet((await params).id);
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
	return handleExamChange((await params).id, request);
}
