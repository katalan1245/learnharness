/* The Connect to Server dialog's bridge (Phase 7): read the saved address,
 * submit a new one (main validates, saves and restarts), or cancel. Nothing
 * else — the dialog page never gets the app window's bridge. */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("lhConnect", {
	current: () => ipcRenderer.invoke("lh:connect:current"),
	submit: (url) => ipcRenderer.invoke("lh:connect:submit", url),
	cancel: () => ipcRenderer.send("lh:connect:cancel"),
});
