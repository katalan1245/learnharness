/** Shared provenance only: no credential-store reads in the agent layer. */
interface AuthBoot {
	/** Names owned by the original launch environment. */
	realEnv: Set<string>;
	/** Names reflected into process.env by LearnHarness's key store. */
	fillGap: Set<string>;
}
const BOOT_KEY = Symbol.for("lh.authBoot");

export function authEnvRecord(): AuthBoot {
	const g = globalThis as Record<symbol, AuthBoot | undefined>;
	if (!g[BOOT_KEY]) g[BOOT_KEY] = { realEnv: new Set(), fillGap: new Set() };
	return g[BOOT_KEY];
}

/** External CLIs own their authentication. Never pass LearnHarness-only injections. */
export function externalCliEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
	const result = { ...env };
	const { realEnv, fillGap } = authEnvRecord();
	for (const name of fillGap) {
		if (!realEnv.has(name)) delete result[name];
	}
	// The per-launch desktop API capability is for the trusted window only
	// (same rule as the browser-service helper's spawn env).
	delete result.LH_DESKTOP_API_SECRET;
	delete result.LH_DESKTOP_SERVER;
	// Cloud-mode sign-in secrets (src/server/cloud-auth.ts) stay in the server.
	delete result.LH_SESSION_SECRET;
	delete result.LH_PASSWORD_HASH;
	// With accounts (src/frontdoor/): the process's own front-door secret.
	delete result.LH_FRONT_DOOR_SECRET;
	// The push key signs reminders; no child process needs it.
	delete result.LH_VAPID_PRIVATE_KEY;
	return result;
}
