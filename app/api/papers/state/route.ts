import { handlePaperState } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (request: Request) => handlePaperState(request);
export const POST = (request: Request) => handlePaperState(request);
