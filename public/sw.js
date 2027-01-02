/*
 * LearnHarness service worker: PUSH ONLY (docs/night-plan.md, group B).
 * It shows the daily reminders and the Sunday summary, and opens the right
 * page on a tap. It has no fetch handler and caches nothing: every page and
 * API request goes to the server exactly as without a service worker.
 */

self.addEventListener("install", () => { self.skipWaiting(); });
self.addEventListener("activate", (event) => { event.waitUntil(self.clients.claim()); });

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
