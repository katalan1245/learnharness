/** Plugins use the documented per-server initialization hook. A plugin failure
 * must not prevent access to existing learning data or teaching/practice. */
export async function register() {
	if (process.env.NEXT_RUNTIME === "nodejs") {
		// Cloud mode must never run half-configured (no password = open server).
		const { cloudConfigError } = await import("./src/server/cloud-auth.ts");
		const cloudError = cloudConfigError();
		if (cloudError) {
			console.error(`[cloud] ${cloudError}`);
			process.exit(1);
		}
		// Node's 250 ms per-address default abandons slow IPv4 connects on DNS64 networks with no IPv6 route.
		(await import("node:net")).setDefaultAutoSelectFamilyAttemptTimeout(2000);
		const { initializeModelCatalog } = await import("./src/server/remote-model-catalog.ts");
		initializeModelCatalog();
		const { initializePlugins } = await import("./src/server/plugins.ts");
		try { await initializePlugins(); }
		catch (error) { console.error("[plugins] Initialization failed; plugin management will report the error:", error); }
		// Daily reminders (web push): a once-a-minute pass, idle without push keys.
		const { startReminderScheduler } = await import("./src/server/reminders.ts");
		startReminderScheduler();
		// AI spending: count every model request and apply the monthly limit.
		const { installSpending } = await import("./src/server/spending.ts");
		installSpending();
		// Daily backups (cloud mode): a copy beside the data folder, and off-site when set up.
		const { startBackupScheduler } = await import("./src/server/backup-schedule.ts");
		startBackupScheduler();
	}
}
