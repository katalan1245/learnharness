import { communityPluginCatalog, pluginInstallRefusal } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
	return communityPluginCatalog.updateSettings((await context.params).id, request);
}
export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
	return pluginInstallRefusal(request) ?? communityPluginCatalog.setAutomaticUpdates((await context.params).id, request);
}
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
	return pluginInstallRefusal(request) ?? communityPluginCatalog.stageUpdate((await context.params).id, request);
}
