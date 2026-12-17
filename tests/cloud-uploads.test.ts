/** Cloud-mode uploads: PUT /api/uploads stores the bytes under the data
 * dir and answers with the server path the composer attaches. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { unstable_doesMiddlewareMatch as unstable_doesProxyMatch } from "next/experimental/testing/server";
import { config } from "../proxy.ts";
import { createSessionToken, hashPassword, SESSION_COOKIE } from "../src/server/cloud-auth.ts";
import { handleUpload, MAX_UPLOAD_BYTES, sanitizeUploadName } from "../src/server/uploads.ts";
import { uploadFailureNotice, uploadFilesToCloud } from "../components/cloud-uploads.ts";

const env = {
	LH_CLOUD: "1",
	LH_PASSWORD_HASH: await hashPassword("pw for tests"),
	LH_SESSION_SECRET: "u".repeat(64),
	LH_ALLOWED_HOSTS: "lh.example.com",
};
const cookie = `${SESSION_COOKIE}=${createSessionToken(env)}`;
const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-uploads-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

function put(name: string, body: BodyInit | null, headers: Record<string, string> = {}) {
	return new Request(`http://lh.example.com/api/uploads?name=${encodeURIComponent(name)}`, {
		method: "PUT", body, headers: { cookie, origin: "http://lh.example.com", ...headers },
		duplex: "half",
	} as RequestInit);
}

describe("upload names", () => {
	it("keep the readable name but never a path, hidden file or control character", () => {
		assert.equal(sanitizeUploadName("week 3 notes.pdf"), "week 3 notes.pdf");
		assert.equal(sanitizeUploadName("../../etc/passwd"), "passwd");
		assert.equal(sanitizeUploadName("C:\\\\Users\\\\me\\\\a.txt"), "a.txt");
		assert.equal(sanitizeUploadName(".env"), "env");
		assert.equal(sanitizeUploadName(".."), "upload");
		assert.equal(sanitizeUploadName("a\u0000b<c>.txt"), "a_b_c_.txt");
		assert.equal(sanitizeUploadName(null), "upload");
		const long = sanitizeUploadName(`${"x".repeat(300)}.pdf`);
		assert.equal(long.length, 120);
		assert.ok(long.endsWith(".pdf"));
	});
});

describe("PUT /api/uploads", () => {
	it("is outside Proxy (large bodies) — the handler applies the policy itself", () => {
		for (const pathname of ["/api/uploads", "/api/uploads/", "/api/uploads?name=a.pdf"]) {
			assert.equal(unstable_doesProxyMatch({ config, nextConfig: {}, url: "http://lh.example.com" + pathname }), false, pathname);
		}
		assert.ok(unstable_doesProxyMatch({ config, nextConfig: {}, url: "http://lh.example.com/api/uploads/other" }));
	});

	it("stores the bytes and returns the server path", async () => {
		const response = await handleUpload(put("board photo.jpg", "jpeg bytes"), { root, env });
		assert.equal(response.status, 201);
		const body = await response.json() as { path: string; name: string; bytes: number };
		assert.equal(body.name, "board photo.jpg");
		assert.equal(body.bytes, 10);
		assert.equal(path.dirname(path.dirname(body.path)), root);
		assert.equal(fs.readFileSync(body.path, "utf8"), "jpeg bytes");
		assert.equal(fs.statSync(body.path).mode & 0o777, 0o600);
	});

	it("never overwrites: the same name twice gets two files", async () => {
		const a = await (await handleUpload(put("same.txt", "one"), { root, env })).json() as { path: string };
		const b = await (await handleUpload(put("same.txt", "two"), { root, env })).json() as { path: string };
		assert.notEqual(a.path, b.path);
		assert.equal(fs.readFileSync(a.path, "utf8"), "one");
	});

	it("requires a session and a same-origin request", async () => {
		const anonymous = new Request("http://lh.example.com/api/uploads?name=a.txt", { method: "PUT", body: "x" });
		assert.equal((await handleUpload(anonymous, { root, env })).status, 401);
		assert.equal((await handleUpload(put("a.txt", "x", { origin: "https://evil.example" }), { root, env })).status, 403);
	});

	it("refuses oversize uploads by declared or actual size and leaves nothing behind", async () => {
		const before = fs.readdirSync(root).length;
		assert.equal((await handleUpload(put("big.bin", "x", { "content-length": String(MAX_UPLOAD_BYTES + 1) }), { root, env })).status, 413);
		const stream = new ReadableStream({ start(controller) { for (let i = 0; i < 4; i++) controller.enqueue(new Uint8Array(1024)); controller.close(); } });
		assert.equal((await handleUpload(put("big.bin", stream), { root, env, maxBytes: 2048 })).status, 413);
		assert.equal(fs.readdirSync(root).length, before);
	});

	it("refuses empty uploads and is absent outside cloud mode", async () => {
		assert.equal((await handleUpload(put("empty.txt", ""), { root, env })).status, 400);
		assert.equal((await handleUpload(put("a.txt", "x"), { root, env: {} })).status, 404);
	});
});

describe("client upload helper", () => {
	it("skips files over 50 MB or empty without contacting the server", async () => {
		let calls = 0;
		const fetcher = (async () => { calls++; return new Response("{}"); }) as unknown as typeof fetch;
		const big = new File(["x"], "big.mov");
		Object.defineProperty(big, "size", { value: MAX_UPLOAD_BYTES + 1 });
		const result = await uploadFilesToCloud([big, new File([], "empty.txt")], fetcher);
		assert.equal(calls, 0);
		assert.deepEqual(result.paths, []);
		assert.equal(result.failures.length, 2);
		assert.match(uploadFailureNotice(result.failures), /^2 files were not attached/);
	});
});
