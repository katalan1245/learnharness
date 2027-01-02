import { handleSpendingGet, handleSpendingPut } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (request: Request) => handleSpendingGet(request);
export const PUT = (request: Request) => handleSpendingPut(request);
