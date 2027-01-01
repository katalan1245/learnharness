/**
 * Cloud-mode file uploads (LH_CLOUD=1). A phone or remote browser has no
 * local path the server can read, so attachments are copied to the server:
 *
 *   PUT /api/uploads?name=<file name>   body = the raw file bytes
 *   → 201 { path: "<data>/uploads/<id>/<name>" }
 *
 * The returned server path enters the draft as the same quoted file chip a
 * desktop attachment produces, so the agents' file tools read it unchanged
 * (cloud mode limits those tools to this uploads folder).
 *
 * The route is outside Proxy (its body clone is capped below this limit), so
 * it applies the shared request policy itself, before reading the body.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";
import { cloudMode } from "./cloud-auth.ts";
import { apiRequestRefusal } from "./desktop-access.ts";
import { queuePaperText } from "./paper-text.ts";

/** Owner decision: 50 MB per file. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const MAX_NAME_LENGTH = 120;

function json(body: object, status: number): Response {
	return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** A safe single path segment that still reads like the original file name. */
export function sanitizeUploadName(raw: string | null | undefined): string {
	let name = (raw ?? "").normalize("NFC");
	name = name.split(/[\\/]/).pop() ?? "";
	// Control characters, and characters that are invalid or awkward in paths on common systems.
	name = name.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "_").trim();
	name = name.replace(/^\.+/, ""); // no hidden files, no "." / ".."
	if (name.length > MAX_NAME_LENGTH) {
		const ext = path.extname(name).slice(0, 16);
		name = name.slice(0, MAX_NAME_LENGTH - ext.length) + ext;
	}
	return name || "upload";
}

export interface UploadOptions {
	root?: string;
	maxBytes?: number;
	env?: Record<string, string | undefined>;
}

export async function handleUpload(request: Request, options: UploadOptions = {}): Promise<Response> {
	const env = options.env ?? process.env;
	const root = options.root ?? PATHS.uploads;
	const maxBytes = options.maxBytes ?? MAX_UPLOAD_BYTES;
	if (!cloudMode(env)) return json({ error: "Uploads are only used on a cloud server." }, 404);
	const refusal = apiRequestRefusal(request, env);
	if (refusal) {
		await request.body?.cancel().catch(() => {});
		return json({ error: refusal }, refusal === "Sign in required." ? 401 : 403);
	}
	if (request.method !== "PUT") return json({ error: "Use PUT." }, 405);
	const declared = Number(request.headers.get("content-length"));
	if (Number.isFinite(declared) && declared > maxBytes) {
		await request.body?.cancel().catch(() => {});
		return json({ error: `Files can be at most ${Math.round(maxBytes / 1024 / 1024)} MB.` }, 413);
	}
	if (!request.body) return json({ error: "Empty upload." }, 400);

	const name = sanitizeUploadName(new URL(request.url).searchParams.get("name"));
	const id = `${new Date().toISOString().slice(0, 10)}-${randomBytes(6).toString("hex")}`;
	const directory = path.join(/* turbopackIgnore: true */ root, id);
	const final = path.join(/* turbopackIgnore: true */ directory, name);
	const partial = path.join(/* turbopackIgnore: true */ directory, `.${name}.part`);
	await fs.promises.mkdir(/* turbopackIgnore: true */ directory, { recursive: true });

	let written = 0;
	const out = fs.createWriteStream(/* turbopackIgnore: true */ partial, { flags: "wx", mode: 0o600 });
	// A failure is reported through the awaited writes below; never as an uncaught event.
	out.on("error", () => {});
	const reader = request.body.getReader();
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			written += value.byteLength;
			if (written > maxBytes) throw Object.assign(new Error("too large"), { status: 413 });
			if (!out.write(value)) await new Promise<void>((resolve, reject) => { out.once("drain", resolve); out.once("error", reject); });
		}
		await new Promise<void>((resolve, reject) => out.end((error?: Error | null) => error ? reject(error) : resolve()));
		if (written === 0) throw Object.assign(new Error("empty"), { status: 400 });
		await fs.promises.rename(/* turbopackIgnore: true */ partial, final);
	} catch (error) {
		await reader.cancel().catch(() => {});
		out.destroy();
		// Let the stream finish opening/closing before its folder is removed.
		if (!out.closed) await new Promise<void>((resolve) => out.once("close", () => resolve()));
		await fs.promises.rm(/* turbopackIgnore: true */ directory, { recursive: true, force: true }).catch(() => {});
		const status = (error as { status?: number }).status;
		if (status === 413) return json({ error: `Files can be at most ${Math.round(maxBytes / 1024 / 1024)} MB.` }, 413);
		if (status === 400) return json({ error: "Empty upload." }, 400);
		return json({ error: "The upload did not finish. Try again." }, 500);
	}
	// A PDF is a paper: pull its text out now, for search across papers.
	if (/\.pdf$/i.test(name) && !options.root) queuePaperText([final]);
	return json({ path: final, name, bytes: written }, 201);
}
