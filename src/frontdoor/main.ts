/**
 * Starts the accounts front door (docs/accounts.md). The Docker image runs
 * this instead of server.js; it starts server.js once per account.
 *
 *   node frontdoor.mjs            (bundled by scripts/build-frontdoor.mjs)
 */
import path from "node:path";
import { cloudConfigError } from "../server/cloud-auth.ts";
import { AccountsStore } from "./accounts.ts";
import { ChildManager, accountsRoot, prepareVolume, separateUsers } from "./children.ts";
import { OffsiteSync } from "./offsite.ts";
import { createFrontDoor } from "./server.ts";

const env = process.env;
const problem = cloudConfigError({ ...env, LH_CLOUD: "1", LH_FRONT_DOOR_SECRET: undefined });
if (problem) {
	console.error(`[front door] ${problem}`);
	process.exit(1);
}

const root = accountsRoot(env);
const store = new AccountsStore(root, env);
try {
	store.ensureStarted();
	const count = store.list().length;
	if (store.byUsername(store.ownerUsername())) {
		console.error(`[front door] A friend's account is also named "${store.ownerUsername()}" (LH_ADMIN_USERNAME). Sign-in with that name always means the owner; rename one of them.`);
	}
	console.log(`[front door] ${count} account${count === 1 ? "" : "s"} besides the admin (${store.ownerUsername()}) in ${store.file}.`);
} catch (error) {
	console.error(`[front door] Cannot read ${store.file}. Fix or move it; nobody can sign in until then.`, error);
	process.exit(1);
}

prepareVolume(env);
console.log(`[front door] Each account's process runs as ${separateUsers(env) ? "its own system user" : "this same system user (not root, or LH_ACCOUNT_USERS=off)"}.`);

const serverScript = path.resolve(env.LH_SERVER_SCRIPT || path.join(path.dirname(process.argv[1] ?? "."), "server.js"));
const children = new ChildManager({ env, serverScript });
children.startIdleTimer();
// The admin's process starts right away, so reminders and the health check work from boot.
children.ensure({ id: "admin", username: store.ownerUsername() }).catch((error) => console.error("[front door]", error));

// Every account's copies go off-site from here, so no account's process holds the keys.
const offsite = new OffsiteSync({ env, accounts: () => store.list().map((account) => ({ id: account.id, username: account.username, uid: account.uid })) });
const offsiteSetup = offsite.config();
console.log(`[front door] Off-site backups: ${offsiteSetup === null ? "not set up" : typeof offsiteSetup === "string" ? offsiteSetup : `every account, to ${offsiteSetup.bucket}`}.`);
offsite.start();

const server = createFrontDoor({ env, store, children, offsite });
const port = Number(env.PORT) || 3000;
const host = env.HOSTNAME || "0.0.0.0";
server.listen(port, host, () => console.log(`[front door] Listening on http://${host}:${port}`));

let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
	process.on(signal, () => {
		if (stopping) return;
		stopping = true;
		console.log(`[front door] ${signal}: stopping every account's process.`);
		server.close();
		offsite.stop();
		children.closeAll().finally(() => process.exit(0));
	});
}
