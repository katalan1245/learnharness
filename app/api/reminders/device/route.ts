import { handleReminderDeviceDelete, handleReminderDeviceLookup, handleReminderDeviceSave } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (request: Request) => handleReminderDeviceLookup(request);
export const PUT = (request: Request) => handleReminderDeviceSave(request);
export const DELETE = (request: Request) => handleReminderDeviceDelete(request);
