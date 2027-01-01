/**
 * Pulling each paper's text out once, for search across papers (night plan
 * D3). New uploads are read right after they land; papers uploaded before
 * this existed are read the first time the papers list or a search needs
 * them. One PDF at a time, so a big library never floods the server.
 */
import fs from "node:fs";
import { PATHS } from "../../config.ts";
import { readPaperText, writePaperText, type PaperText } from "../store/papers.ts";

/** Bigger than any paper; a book past this is kept without text. */
const MAX_PAGES = 3000;

export type PaperTextExtractor = (pdfPath: string) => Promise<string[]>;

const defaultExtractor: PaperTextExtractor = async (pdfPath) => {
	const { convertPdf } = await import("../agent/subagents/pdf-ops.ts");
	const conversion = await convertPdf(new Uint8Array(await fs.promises.readFile(pdfPath)), MAX_PAGES);
	// Unreadable or too long: keep an empty text so it isn't retried on every search.
	if (conversion.kind !== "converted") return [];
	return conversion.pages.map((page) => (page.kind === "text" ? page.markdown : ""));
};

interface TextQueue {
	chain: Promise<unknown>;
	inFlight: Map<string, Promise<PaperText | null>>;
}
const globalState = globalThis as typeof globalThis & { __lhPaperTextQueue?: TextQueue };
const queue = (): TextQueue => (globalState.__lhPaperTextQueue ??= { chain: Promise.resolve(), inFlight: new Map() });

export interface PaperTextOptions {
	dataRoot?: string;
	extract?: PaperTextExtractor;
}

/** The paper's text, pulling it out first when it isn't kept yet. */
export function ensurePaperText(pdfPath: string, options: PaperTextOptions = {}): Promise<PaperText | null> {
	const kept = readPaperText(pdfPath, options.dataRoot);
	if (kept) return Promise.resolve(kept);
	const q = queue();
	const key = `${options.dataRoot ?? PATHS.data}\u0000${pdfPath}`;
	const running = q.inFlight.get(key);
	if (running) return running;
	const extract = options.extract ?? defaultExtractor;
	const job = q.chain.then(async () => {
		const again = readPaperText(pdfPath, options.dataRoot);
		if (again) return again;
		let pages: string[];
		try {
			pages = await extract(pdfPath);
		} catch {
			pages = [];
		}
		return writePaperText(pdfPath, pages, options.dataRoot);
	}).catch(() => null).finally(() => { q.inFlight.delete(key); });
	q.inFlight.set(key, job);
	q.chain = job;
	return job;
}

/** Start pulling text out in the background (fire and forget). */
export function queuePaperText(pdfPaths: readonly string[], options: PaperTextOptions = {}): void {
	for (const pdfPath of pdfPaths) {
		if (!/\.pdf$/i.test(pdfPath) || readPaperText(pdfPath, options.dataRoot)) continue;
		void ensurePaperText(pdfPath, options);
	}
}

/** Wait (up to `budgetMs`) for the given papers' text; returns how many
 *  are still being read when the budget runs out. */
export async function awaitPaperTexts(pdfPaths: readonly string[], budgetMs: number, options: PaperTextOptions = {}): Promise<number> {
	const missing = pdfPaths.filter((p) => !readPaperText(p, options.dataRoot));
	if (missing.length === 0) return 0;
	let done = 0;
	const all = Promise.all(missing.map((p) => ensurePaperText(p, options).finally(() => { done++; })));
	let timer: ReturnType<typeof setTimeout> | undefined;
	await Promise.race([all, new Promise<void>((resolve) => { timer = setTimeout(resolve, budgetMs); })]);
	clearTimeout(timer);
	return missing.length - done;
}
