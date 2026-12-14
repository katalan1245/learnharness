"use client";

/**
 * Cloud mode (LH_CLOUD=1, marked on <html data-lh-cloud>): a phone or remote
 * browser cannot hand the server a local file path, so attachments are
 * uploaded (PUT /api/uploads) and the server copy's path is attached instead.
 * The desktop bridge (window.lh.getPathForFile) still wins where it exists.
 */

/** Mirrors src/server/uploads.ts MAX_UPLOAD_BYTES (owner decision: 50 MB). */
export const MAX_CLOUD_UPLOAD_BYTES = 50 * 1024 * 1024;

export function cloudUploadsEnabled(): boolean {
	return typeof document !== "undefined" && document.documentElement.dataset.lhCloud === "1";
}

export interface CloudUploadResult {
	paths: string[];
	/** One short reason per file that could not be uploaded. */
	failures: string[];
}

/** Uploads one at a time (a phone link is the bottleneck, and order is kept). */
export async function uploadFilesToCloud(files: Iterable<File>, fetcher: typeof fetch = fetch): Promise<CloudUploadResult> {
	const paths: string[] = [];
	const failures: string[] = [];
	for (const file of files) {
		if (file.size > MAX_CLOUD_UPLOAD_BYTES) { failures.push(`${file.name}: larger than 50 MB`); continue; }
		if (file.size === 0) { failures.push(`${file.name}: empty file`); continue; }
		try {
			const response = await fetcher(`/api/uploads?name=${encodeURIComponent(file.name)}`, {
				method: "PUT",
				headers: { "Content-Type": "application/octet-stream" },
				body: file,
			});
			const body = await response.json().catch(() => null) as { path?: unknown; error?: unknown } | null;
			if (response.ok && typeof body?.path === "string") paths.push(body.path);
			else failures.push(`${file.name}: ${typeof body?.error === "string" ? body.error : `upload failed (${response.status})`}`);
		} catch {
			failures.push(`${file.name}: could not reach the server`);
		}
	}
	return { paths, failures };
}

export function uploadFailureNotice(failures: readonly string[]): string {
	if (failures.length === 0) return "";
	return failures.length === 1 ? `Not attached — ${failures[0]}` : `${failures.length} files were not attached — ${failures.join("; ")}`;
}
