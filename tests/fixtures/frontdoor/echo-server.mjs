// A stand-in for server.js in tests/frontdoor.test.ts: answers every request
// with the headers it got and the environment it was started with.
import http from "node:http";

const server = http.createServer((req, res) => {
	if (req.url === "/api/internal/backup") {
		// Like the real server: signed in only with the front door's secret and an account name.
		if (req.headers["x-lh-front-door"] !== process.env.LH_FRONT_DOOR_SECRET || !req.headers["x-lh-account"]) {
			res.writeHead(401, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Sign in required." }));
			return;
		}
	}
	if (req.url === "/api/internal/backup" && req.method === "POST") {
		// Tells the test that a copy was asked for before the pause.
		console.log(`pause backup for ${req.headers["x-lh-account"]}`);
		res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true }));
		return;
	}
	if (req.url === "/api/internal/busy") {
		res.writeHead(200, { "Content-Type": "application/json" });
		res.end(JSON.stringify({ busy: process.env.ECHO_BUSY === "1" }));
		return;
	}
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", () => {
		res.writeHead(200, { "Content-Type": "application/json" });
		res.end(JSON.stringify({ url: req.url, method: req.method, headers: req.headers, body: body.length > 4096 ? `${body.length} bytes` : body, env: process.env, uid: process.getuid?.() }));
	});
});
server.listen(Number(process.env.PORT), process.env.HOSTNAME);
process.on("SIGTERM", () => server.close(() => process.exit(0)));
