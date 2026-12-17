/** Current optional learner-source preferences, wired by the server
 * composition root into the #157 policy seam. Mandatory #421 protection
 * stays in fs-shared; do NOT add a whole data/userData denial here. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PATHS } from "../../config.ts";
import type { FileAccessPolicy } from "../agent/tools/file-access.ts";
import { readFileAccessSettings } from "../store/settings.ts";
import { cloudMode } from "./cloud-auth.ts";

/** Shown in Settings → Agent → Tools while cloud mode overrides the preference. */
export const CLOUD_FILE_ACCESS_NOTICE = "Cloud mode: agents can only read files you upload. These folder settings are not used on this server.";

/** On a shared server the home folder holds the process environment, CLI
 *  logins and app internals, so cloud mode fixes the policy to uploads. */
function cloudFileAccessPolicy(): FileAccessPolicy {
	try { fs.mkdirSync(PATHS.uploads, { recursive: true }); } catch { /* reported as unavailable by the resolver */ }
	return { restricted: true, folders: [PATHS.uploads] };
}

export function expandFolder(folder: string, home: string = os.homedir()): string {
	if (folder === "~") return home;
	if (folder.startsWith("~/")) return path.join(home, folder.slice(2));
	if (!path.isAbsolute(folder)) throw new Error("Invalid file-access folder for this server filesystem");
	return path.resolve(folder);
}

export function fileAccessPolicy(): FileAccessPolicy {
	if (cloudMode()) return cloudFileAccessPolicy();
	const result = readFileAccessSettings();
	if (!result.ok) return { restricted: true, folders: [], error: result.error };
	return { restricted: result.settings.restricted, folders: result.settings.folders.map((folder) => expandFolder(folder)) };
}

/** Safe UI diagnostic, no raw JSON/file contents. A corrupt record must
 * not make the restriction toggle appear safely OFF while reads are blocked. */
export function fileAccessConfigurationError(): string | null {
	if (cloudMode()) return CLOUD_FILE_ACCESS_NOTICE;
	const result = readFileAccessSettings();
	return result.ok ? null : result.error;
}
