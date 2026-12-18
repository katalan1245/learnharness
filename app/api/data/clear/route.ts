import { handleDataClear, handleDataCounts } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
	return handleDataCounts(request);
}

export function POST(request: Request) {
	return handleDataClear(request);
}
