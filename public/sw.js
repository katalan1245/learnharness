/*
 * LearnHarness service worker.
 * - Push (docs/night-plan.md, group B): it shows the daily reminders and the
 *   Sunday summary, and opens the right page on a tap.
 * - Offline review (docs/offline-review.md): when a page can't be loaded
 *   (no connection, or the server is restarting), it shows the offline review
 *   page that the app saved in the "lh-offline-v1" cache. It caches nothing
 *   itself, and every request that the server answers goes through untouched:
 *   only page loads and the offline page's own files are looked at.
 */
const OFFLINE_CACHE = "lh-offline-v1";
const OFFLINE_PAGE = "/offline/review.html";
// Railway answers these while a deploy restarts the server.
const UNAVAILABLE = new Set([502, 503, 504]);

self.addEventListener("install", () => { self.skipWaiting(); });
self.addEventListener("activate", (event) => { event.waitUntil(self.clients.claim()); });

async function fromCache(path) {
	const cache = await caches.open(OFFLINE_CACHE);
	return (await cache.match(path, { ignoreSearch: true })) || null;
}

self.addEventListener("fetch", (event) => {
	const request = event.request;
	if (request.method !== "GET") return;
	const url = new URL(request.url);
	if (url.origin !== self.location.origin) return;
	const page = request.mode === "navigate";
	if (!page && !url.pathname.startsWith("/offline/")) return;
	event.respondWith((async () => {
		let response;
		try { response = await fetch(request); } catch { response = null; }
		if (response && !UNAVAILABLE.has(response.status)) return response;
		const saved = await fromCache(page ? OFFLINE_PAGE : url.pathname);
		return saved || response || Response.error();
	})());
});

self.addEventListener("push", (event) => {
	let message = {};
	try { message = event.data ? event.data.json() : {}; } catch { message = { title: event.data ? event.data.text() : "" }; }
	const title = typeof message.title === "string" && message.title ? message.title : "LearnHarness";
	const url = typeof message.url === "string" && message.url.startsWith("/") && !/^\/[\/\\]/.test(message.url) ? message.url : "/";
	event.waitUntil(self.registration.showNotification(title, {
		body: typeof message.body === "string" ? message.body : "",
		tag: typeof message.tag === "string" ? message.tag : undefined,
		icon: "/apple-icon.png",
		badge: "/apple-icon.png",
		data: { url },
	}));
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const target = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin);
	// Only ever open a page of this app.
	const url = target.origin === self.location.origin ? target.href : new URL("/", self.location.origin).href;
	event.waitUntil((async () => {
		const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
		for (const client of windows) {
			if (new URL(client.url).origin !== self.location.origin) continue;
			await client.focus();
			if ("navigate" in client) { try { await client.navigate(url); return; } catch { /* fall through to a new window */ } }
		}
		await self.clients.openWindow(url);
	})());
});
