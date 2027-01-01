import { handleVideoNotes } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
	return handleVideoNotes((await ctx.params).id, request);
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
	return handleVideoNotes((await ctx.params).id, request);
}
