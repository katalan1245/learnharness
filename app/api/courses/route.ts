import { handleCourseCreate, handleCourseList } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = () => handleCourseList();
export const POST = (request: Request) => handleCourseCreate(request);
