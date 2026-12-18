import { handlePaperImport } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (request: Request) => handlePaperImport(request);
