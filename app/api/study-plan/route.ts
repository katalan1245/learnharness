import { handleStudyPlanDelete, handleStudyPlanGet, handleStudyPlanPut } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (request: Request) => handleStudyPlanGet(request);
export const PUT = (request: Request) => handleStudyPlanPut(request);
export const DELETE = () => handleStudyPlanDelete();
