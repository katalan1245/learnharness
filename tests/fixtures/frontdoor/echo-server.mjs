// A stand-in for server.js in tests/frontdoor.test.ts: answers every request
// with the headers it got and the environment it was started with.
import http from "node:http";

const server = http.createServer((req, res) => {
	if (req.url === "/api/internal/busy") {
		// Like the real server: without the account's name the request is signed out.
		if (!req.headers["x-lh-account"]) { res.writeHead(401); res.end("{}"); return; }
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
