/**
 * CLEAR ALL DATA (Settings → General → Danger zone): deletes the learner's
 * learning data and keeps everything that configures the app.
 *
 * Deleted (folders inside the data directory, recreated empty):
 *   chats, graph (incl. session folders and imported notes), courses, exams, jobs,
 *   uploads (files and papers), papers (highlights and notes), debug,
 *   progress (study time: the streak and the Progress page's minutes) and
 *   video-notes (notes on a lesson's videos).
 * Kept: settings.json, graph/render-settings.json (the graph's settings
 * panel), prompts, themes, dictation models, reminder devices, plugins and their
 * data, provider keys (auth.json, outside the data dir), subscription
 * logins and the cloud password.
 *
 * Before deleting, every running turn, job, extraction and plugin worker is
 * stopped, and the clear waits (briefly) for turns to settle so a settling
 * turn does not write its chat back after the delete.
 */
import fs from "node:fs";
import path from "node:path";
import { PATHS, RENDER_SETTINGS_FILE } from "../../config.ts";
import { stopAllShareLinks } from "./share.ts";
import { emit } from "../core/events.ts";
import { abortExtraction, extractionStatuses } from "../agent/subagents/extraction.ts";
import { apiRequestRefusal, CLOUD_SIGN_IN_REQUIRED } from "./desktop-access.ts";
import { abortJob } from "./jobs.ts";
import { abortPluginWorkerActivity, pluginWorkerActivities } from "./plugin-worker-activity.ts";
import { abortTurn, runningTurnChatIds } from "./turn-runs.ts";

export const CLEARED_FOLDERS = ["chats", "graph", "courses", "exams", "jobs", "uploads", "papers", "debug", "progress", "video-notes"] as const;
export const CLEAR_CONFIRMATION = "DELETE";

export interface DataCounts {
	sessions: number;
	courses: number;
	graphEntries: number;
	papers: number;
	files: number;
}

function names(directory: string): string[] {
	try {
		return fs.readdirSync(/* turbopackIgnore: true */ directory);
	} catch {
		return [];
	}
}

function lineCount(file: string): number {
	try {
		return fs.readFileSync(/* turbopackIgnore: true */ file, "utf8").split("\n").filter((line) => line.trim()).length;
	} catch {
		return 0;
	}
}

/** Uploaded files under uploads/<id>/<name>, skipping in-flight partials. */
function uploadedFiles(uploads: string): string[] {
	const files: string[] = [];
	for (const id of names(uploads)) {
		for (const name of names(path.join(/* turbopackIgnore: true */ uploads, id))) {
			if (!name.startsWith(".")) files.push(name);
		}
	}
	return files;
}

/** What a clear would delete, for the confirm dialog. */
export function dataCounts(root: string = PATHS.data): DataCounts {
	const join = (...parts: string[]) => path.join(/* turbopackIgnore: true */ root, ...parts);
	const files = uploadedFiles(join("uploads"));
	return {
		sessions: names(join("chats")).filter((name) => name.endsWith(".json")).length,
		courses: names(join("courses")).filter((name) => name.endsWith(".json")).length,
		graphEntries: lineCount(join("graph", "nodes.jsonl")),
		papers: files.filter((name) => /\.pdf$/i.test(name)).length,
		files: files.length,
	};
}

export interface ClearDeps {
	root?: string;
	/** How long to wait for stopped turns to settle (ms). */
	settleTimeoutMs?: number;
}

/** Stop everything that writes learning data. Returns how many were stopped. */
function stopActivity(root: string): number {
	let stopped = 0;
	for (const chatId of runningTurnChatIds()) if (abortTurn(chatId).ok) stopped++;
	const jobs = path.join(/* turbopackIgnore: true */ root, "jobs");
	for (const name of names(jobs)) {
		if (name.endsWith(".json") && abortJob(name.slice(0, -5)).ok) stopped++;
	}
	for (const run of extractionStatuses()) if (abortExtraction(run.chatId)) stopped++;
	for (const worker of pluginWorkerActivities()) if (abortPluginWorkerActivity(worker.id)) stopped++;
	return stopped;
}

async function waitForTurns(timeoutMs: number): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (runningTurnChatIds().length > 0 && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

/** Delete the learning-data folders and recreate them empty. */
export async function clearLearningData(deps: ClearDeps = {}): Promise<DataCounts> {
	const root = deps.root ?? PATHS.data;
	const counts = dataCounts(root);
	const courseIds = names(path.join(/* turbopackIgnore: true */ root, "courses"))
		.filter((name) => name.endsWith(".json"))
		.map((name) => name.slice(0, -5));
	stopActivity(root);
	await waitForTurns(deps.settleTimeoutMs ?? 5000);
	// The graph's display settings live in graph/ but are settings, not data.
	const renderSettingsFile = path.join(/* turbopackIgnore: true */ root, "graph", path.basename(RENDER_SETTINGS_FILE));
	let renderSettings: Buffer | undefined;
	try {
		renderSettings = fs.readFileSync(/* turbopackIgnore: true */ renderSettingsFile);
	} catch { /* never set */ }
	for (const folder of CLEARED_FOLDERS) {
		const directory = path.join(/* turbopackIgnore: true */ root, folder);
		fs.rmSync(/* turbopackIgnore: true */ directory, { recursive: true, force: true });
		fs.mkdirSync(/* turbopackIgnore: true */ directory, { recursive: true });
	}
	stopAllShareLinks(root);
	if (renderSettings) fs.writeFileSync(/* turbopackIgnore: true */ renderSettingsFile, renderSettings);
	emit("chats-changed", {});
	emit("jobs-changed", {});
	emit("activity-changed", {});
	emit("sources-changed", {});
	for (const courseId of courseIds) emit("courses-changed", { courseId });
	emit("exams-changed", {});
	return counts;
}

function json(body: object, status: number): Response {
	return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function refusal(request: Request): Response | null {
	const reason = apiRequestRefusal(request);
	return reason ? json({ error: reason }, reason === CLOUD_SIGN_IN_REQUIRED ? 401 : 403) : null;
}

/** GET /api/data/clear — the counts the confirm dialog shows. */
export function handleDataCounts(request: Request, deps: ClearDeps = {}): Response {
	return refusal(request) ?? json({ counts: dataCounts(deps.root ?? PATHS.data) }, 200);
}

/** POST /api/data/clear — body {confirm: "DELETE"}. */
export async function handleDataClear(request: Request, deps: ClearDeps = {}): Promise<Response> {
	const refused = refusal(request);
	if (refused) return refused;
	const body = await request.json().catch(() => null) as { confirm?: unknown } | null;
	if (body?.confirm !== CLEAR_CONFIRMATION) {
		return json({ error: `Type ${CLEAR_CONFIRMATION} to confirm.` }, 400);
	}
	const deleted = await clearLearningData(deps);
	return json({ ok: true, deleted }, 200);
}
