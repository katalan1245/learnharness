import { handleCourseChange, handleCourseGet } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
	return handleCourseGet((await params).id);
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
	return handleCourseChange((await params).id, request);
}
