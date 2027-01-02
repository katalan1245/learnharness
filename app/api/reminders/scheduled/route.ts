import { handleScheduledReminderAdd, handleScheduledReminderDelete } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (request: Request) => handleScheduledReminderAdd(request);
export const DELETE = (request: Request) => handleScheduledReminderDelete(request);
