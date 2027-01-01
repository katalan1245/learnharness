/**
 * Add a paper from a link (docs/archive/courses-plan.md, round 1; part 5 of the
 * paper reader plan): download a PDF into uploads so the paper reader can
 * open it. Used by course research (papers attached to lessons) and by the
 * composer's "Paper from link".
 *
 * Public addresses only (safeFetch), PDF bytes only (the %PDF- signature,
 * not the server's content-type), the upload size cap, written atomically.
 * Cloud mode only, like the reader.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";
import { safeFetch } from "../agent/tools/safe-fetch.ts";
import { cloudMode } from "./cloud-auth.ts";
import { queuePaperText } from "./paper-text.ts";
import { MAX_UPLOAD_BYTES, sanitizeUploadName } from "./uploads.ts";

const TIMEOUT_MS = 60_000;

/** arXiv abstract and listing links → the PDF link; other links unchanged. */
export function pdfUrlFor(raw: string): string | null {
	let url: URL;
	try { url = new URL(raw.trim()); } catch { return null; }
	if (url.protocol !== "https:" && url.protocol !== "http:") return null;
	const host = url.hostname.replace(/^www\./, "");
	if (host === "arxiv.org" || host === "export.arxiv.org") {
		const m = url.pathname.match(/^\/(?:abs|pdf|html)\/(.+?)(?:\.pdf)?\/?$/);
		if (m) return `https://arxiv.org/pdf/${m[1]}`;
	}
	return url.toString();
}

/** A readable file name: the arXiv id, else the link's last path part. */
export function paperFileName(url: string, title?: string): string {
	const fromTitle = title?.trim() ? `${title.trim().slice(0, 80)}.pdf` : "";
	if (fromTitle) return sanitizeUploadName(fromTitle);
	const last = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() ?? "paper");
	return sanitizeUploadName(/\.pdf$/i.test(last) ? last : `${last}.pdf`);
}

export type PaperImport = { ok: true; path: string; name: string; bytes: number } | { ok: false; error: string };

export async function importPaperFromUrl(rawUrl: string, options: { title?: string; root?: string; maxBytes?: number; env?: NodeJS.ProcessEnv } = {}): Promise<PaperImport> {
	if (!cloudMode(options.env)) return { ok: false, error: "Papers from links need the cloud server." };
	const url = pdfUrlFor(rawUrl);
	if (!url) return { ok: false, error: "That is not a web link." };
	const root = options.root ?? PATHS.uploads;
	const maxBytes = options.maxBytes ?? MAX_UPLOAD_BYTES;
	let res: Response;
	try {
		res = await safeFetch(url, { redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: "application/pdf" } });
	} catch (error) {
		return { ok: false, error: `Couldn't download it (${error instanceof Error ? error.message : "network error"}).` };
	}
	if (!res.ok || !res.body) return { ok: false, error: `Couldn't download it (HTTP ${res.status}).` };
	const declared = Number(res.headers.get("content-length"));
	if (Number.isFinite(declared) && declared > maxBytes) {
		await res.body.cancel().catch(() => {});
		return { ok: false, error: `It's larger than ${Math.round(maxBytes / 1024 / 1024)} MB.` };
	}
	const chunks: Uint8Array[] = [];
	let total = 0;
	const reader = res.body.getReader();
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			total += value.byteLength;
			if (total > maxBytes) {
				await reader.cancel().catch(() => {});
				return { ok: false, error: `It's larger than ${Math.round(maxBytes / 1024 / 1024)} MB.` };
			}
			chunks.push(value);
		}
	} catch {
		return { ok: false, error: "The download stopped. Try again." };
	}
	const bytes = Buffer.concat(chunks);
	if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") return { ok: false, error: "That link isn't a PDF." };
	const name = paperFileName(url, options.title);
	const dir = path.join(/* turbopackIgnore: true */ root, `${new Date().toISOString().slice(0, 10)}-${randomBytes(6).toString("hex")}`);
	await fs.promises.mkdir(/* turbopackIgnore: true */ dir, { recursive: true });
	const final = path.join(/* turbopackIgnore: true */ dir, name);
	const partial = path.join(/* turbopackIgnore: true */ dir, `.${name}.part`);
	await fs.promises.writeFile(/* turbopackIgnore: true */ partial, bytes, { mode: 0o600, flag: "wx" });
	await fs.promises.rename(/* turbopackIgnore: true */ partial, final);
	// Pull its text out now, for search across papers.
	if (!options.root) queuePaperText([final]);
	return { ok: true, path: final, name, bytes: bytes.length };
}
