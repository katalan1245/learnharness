import { handleUpload } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Outside Proxy (see proxy.ts): the handler applies the cloud request policy
// itself before reading the body, so large files are never cut short.
export const PUT = handleUpload;
export const POST = handleUpload;
export const GET = handleUpload;
