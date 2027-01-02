import { handleShareAction, handleShareList } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = () => handleShareList();
export const POST = (request: Request) => handleShareAction(request);
