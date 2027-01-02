import { handleExamCreate, handleExamList } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (request: Request) => handleExamList(request);
export const POST = (request: Request) => handleExamCreate(request);
