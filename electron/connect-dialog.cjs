/**
 * The Connect to Server dialog (Phase 7): a small modal window running a
 * local page (connect.html) with its own three-call bridge. Main validates
 * the address (server-target.cjs), and on success hands it to onConnect,
 * which saves it and restarts the app.
 */

const path = require("node:path");
const { parseServerUrl } = require("./server-target.cjs");

let open = null;

/**
 * firstRun: the fresh-install question. Cancel becomes "Use this PC only"
 * (onLocal), and the page shows first-launch wording.
 */
function openConnectDialog({ BrowserWindow, ipcMain, parent, current, onConnect, firstRun = false, onLocal }) {
	if (open && !open.isDestroyed()) { open.focus(); return open; }
	const win = new BrowserWindow({
		parent: parent && !parent.isDestroyed() ? parent : undefined,
		modal: Boolean(parent && !parent.isDestroyed()),
		width: 460,
		height: firstRun ? 340 : 300,
		resizable: false,
		minimizable: false,
		maximizable: false,
		fullscreenable: false,
		title: firstRun ? "Welcome to LearnHarness" : "Connect to Server",
		autoHideMenuBar: true,
		show: false,
		webPreferences: {
			contextIsolation: true,
			sandbox: true,
			nodeIntegration: false,
			preload: path.join(__dirname, "connect-preload.cjs"),
		},
	});
	open = win;
	const fromDialog = (event) => !win.isDestroyed() && event.sender === win.webContents;
	const currentHandler = (event) => (fromDialog(event) ? current ?? "" : "");
	const submitHandler = (event, input) => {
		if (!fromDialog(event)) return { error: "Untrusted request." };
		const parsed = parseServerUrl(input);
		if (parsed.error) return { error: parsed.error };
		win.close();
		onConnect(parsed.origin);
		return { ok: true };
	};
	const cancelHandler = (event) => {
		if (!fromDialog(event)) return;
		win.close();
		if (firstRun) onLocal?.();
	};
	ipcMain.handle("lh:connect:current", currentHandler);
	ipcMain.handle("lh:connect:submit", submitHandler);
	ipcMain.on("lh:connect:cancel", cancelHandler);
	win.once("closed", () => {
		ipcMain.removeHandler("lh:connect:current");
		ipcMain.removeHandler("lh:connect:submit");
		ipcMain.removeListener("lh:connect:cancel", cancelHandler);
		if (open === win) open = null;
	});
	// The page never navigates or opens windows.
	win.webContents.on("will-navigate", (event) => event.preventDefault());
	win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
	win.once("ready-to-show", () => win.show());
	void win.loadFile(path.join(__dirname, "connect.html"), firstRun ? { query: { first: "1" } } : undefined);
	return win;
}

module.exports = { openConnectDialog };
