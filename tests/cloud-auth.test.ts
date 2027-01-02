/**
 * Cloud mode (LH_CLOUD=1): password login, signed session cookie, gating of
 * every page and API route, reverse-proxy origin handling, rate limiting,
 * secret stripping from child processes and the uploads-only file policy.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch as unstable_doesProxyMatch } from "next/experimental/testing/server";
import { config, proxy } from "../proxy.ts";
import {
	cloudConfigError,
	cloudPublicPath,
	createSessionToken,
	effectiveOrigin,
	hashPassword,
	isPasswordHash,
	LOGIN_MAX_FAILURES_GLOBAL,
	LOGIN_MAX_FAILURES_PER_CLIENT,
	LOGIN_WINDOW_MS,
	loginClientKey,
	LoginRateLimiter,
	CLOUD_SECRET_ENV,
	safeNextPath,
	SESSION_COOKIE,
	SESSION_MAX_AGE_SECONDS,
	sessionCookieValue,
	verifyPassword,
	verifySessionToken,
} from "../src/server/cloud-auth.ts";
import { cloudLogin, cloudLogout } from "../src/server/cloud-login.ts";
import { apiRequestRefusal, CLOUD_SIGN_IN_REQUIRED, subscriptionRequestOrigin } from "../src/server/desktop-access.ts";
import { externalCliEnv } from "../src/core/auth-env.ts";
import { browserServiceSpawnEnv } from "../src/agent/subagents/headless.ts";

const PASSWORD = "correct horse battery";
const PASSWORD_HASH = await hashPassword(PASSWORD);
const SECRET = "s".repeat(64);
const cloudEnv = { LH_CLOUD: "1", LH_PASSWORD_HASH: PASSWORD_HASH, LH_SESSION_SECRET: SECRET, LH_DESKTOP_SERVER: undefined, LH_DESKTOP_API_SECRET: undefined, LH_ALLOWED_HOSTS: "lh.example.com", LH_TRUST_PROXY: undefined };

function withEnv<T>(values: Record<string, string | undefined>, run: () => T): T {
	const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
	for (const [key, value] of Object.entries(values)) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	try {
		return run();
	} finally {
		for (const [key, value] of Object.entries(saved)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

function cookieFor(env = cloudEnv): string {
	return `${SESSION_COOKIE}=${createSessionToken(env)}`;
}

describe("password hashing", () => {
	it("verifies the right password only", async () => {
		assert.ok(isPasswordHash(PASSWORD_HASH));
		assert.match(PASSWORD_HASH, /^scrypt:32768:8:1:/);
		assert.equal(PASSWORD_HASH.includes("$"), false, "no $: env files and compose would interpolate it");
		assert.equal(await verifyPassword(PASSWORD, PASSWORD_HASH), true);
		assert.equal(await verifyPassword("wrong", PASSWORD_HASH), false);
		assert.equal(await verifyPassword(PASSWORD, "plain-text"), false);
	});

	it("salts every hash", async () => {
		assert.notEqual(await hashPassword(PASSWORD), PASSWORD_HASH);
	});

	it("rejects malformed or abusive parameters", () => {
		for (const value of [undefined, "", "scrypt:3:8:1:AAAAAAAAAAA=:AAAAAAAAAAAAAAAAAAAAAA==", `scrypt:${1 << 24}:8:1:AAAAAAAAAAA=:AAAAAAAAAAAAAAAAAAAAAA==`, "bcrypt:x"]) {
			assert.equal(isPasswordHash(value), false, String(value));
		}
	});
});

describe("cloud configuration", () => {
	it("is off unless LH_CLOUD=1", () => {
		assert.equal(cloudConfigError({}), null);
	});

	it("requires a password hash and a long session secret", () => {
		assert.match(cloudConfigError({ LH_CLOUD: "1", LH_SESSION_SECRET: SECRET })!, /LH_PASSWORD_HASH/);
		assert.match(cloudConfigError({ LH_CLOUD: "1", LH_PASSWORD_HASH: PASSWORD_HASH, LH_SESSION_SECRET: "short" })!, /LH_SESSION_SECRET/);
		assert.equal(cloudConfigError(cloudEnv), null);
	});

	it("cannot be combined with the desktop shell", () => {
		assert.match(cloudConfigError({ ...cloudEnv, LH_DESKTOP_SERVER: "1" })!, /desktop/);
	});
});

describe("session tokens", () => {
	it("round-trips and expires after 90 days", () => {
		const now = Date.UTC(2026, 0, 1);
		const token = createSessionToken(cloudEnv, now);
		assert.equal(verifySessionToken(token, cloudEnv, now), true);
		assert.equal(verifySessionToken(token, cloudEnv, now + (SESSION_MAX_AGE_SECONDS - 60) * 1000), true);
		assert.equal(verifySessionToken(token, cloudEnv, now + (SESSION_MAX_AGE_SECONDS + 1) * 1000), false);
	});

	it("is invalidated by rotating the secret or the password", async () => {
		const token = createSessionToken(cloudEnv);
		assert.equal(verifySessionToken(token, { ...cloudEnv, LH_SESSION_SECRET: "t".repeat(64) }), false);
		assert.equal(verifySessionToken(token, { ...cloudEnv, LH_PASSWORD_HASH: await hashPassword("another password") }), false);
	});

	it("rejects tampering and junk", () => {
		const token = createSessionToken(cloudEnv);
		const [version, expires, nonce, mac] = token.split(".");
		assert.equal(verifySessionToken(`${version}.${Number(expires) + 1000}.${nonce}.${mac}`, cloudEnv), false);
		for (const value of [undefined, null, "", "v1.1.2", "v2.1.2.3", token + "x", "x".repeat(600)]) {
			assert.equal(verifySessionToken(value, cloudEnv), false, String(value));
		}
	});

	it("never verifies when cloud mode is misconfigured", () => {
		const token = createSessionToken(cloudEnv);
		assert.equal(verifySessionToken(token, { ...cloudEnv, LH_SESSION_SECRET: undefined }), false);
	});

	it("reads only the session cookie", () => {
		assert.equal(sessionCookieValue(`a=1; ${SESSION_COOKIE}=abc ; b=2`), "abc");
		assert.equal(sessionCookieValue(`x${SESSION_COOKIE}=abc`), undefined);
		assert.equal(sessionCookieValue(null), undefined);
	});
});

describe("cloud request policy", () => {
	const url = "http://lh.example.com/api/settings";

	it("refuses every method without a session, accepts with one", () => {
		for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]) {
			assert.equal(apiRequestRefusal(new Request(url, { method }), cloudEnv), CLOUD_SIGN_IN_REQUIRED, method);
			assert.equal(apiRequestRefusal(new Request(url, { method, headers: { cookie: cookieFor() } }), cloudEnv), undefined, method);
		}
	});

	it("keeps the Host check and the cross-site write check", () => {
		const cookie = cookieFor();
		assert.match(apiRequestRefusal(new Request("http://rebind.attacker.example/api/settings", { headers: { cookie } }), cloudEnv)!, /host/i);
		assert.match(apiRequestRefusal(new Request(url, { method: "POST", headers: { cookie, origin: "https://evil.example" } }), cloudEnv)!, /Cross-site/);
		assert.match(apiRequestRefusal(new Request(url, { method: "POST", headers: { cookie, "sec-fetch-site": "cross-site" } }), cloudEnv)!, /Cross-site/);
	});

	it("uses forwarded scheme/host only with LH_TRUST_PROXY=1", () => {
		const cookie = cookieFor();
		const behindProxy = (env: Record<string, string | undefined>) => new Request("http://10.0.0.2:3000/api/settings", {
			method: "POST",
			headers: { cookie, host: "10.0.0.2:3000", origin: "https://lh.example.com", "x-forwarded-proto": "https", "x-forwarded-host": "lh.example.com" },
		});
		assert.match(apiRequestRefusal(behindProxy(cloudEnv), cloudEnv)!, /Cross-site/);
		const trusted = { ...cloudEnv, LH_TRUST_PROXY: "1" };
		assert.equal(apiRequestRefusal(behindProxy(trusted), trusted), undefined);
		assert.equal(effectiveOrigin(behindProxy(trusted), trusted), "https://lh.example.com");
		// Routes with their own same-origin checks (Claude Code status, custom providers) agree.
		assert.equal(subscriptionRequestOrigin(behindProxy(trusted), trusted), "https://lh.example.com");
		assert.equal(subscriptionRequestOrigin(behindProxy(cloudEnv), cloudEnv), "http://10.0.0.2:3000");
		assert.equal(subscriptionRequestOrigin(behindProxy({}), {}), "http://10.0.0.2:3000", "never forwarded outside cloud mode");
	});
});

describe("cloud Proxy", () => {
	const origin = "http://lh.example.com";

	it("matches pages and API routes, but not Next build assets", () => {
		for (const pathname of ["/", "/chat/new", "/settings", "/login", "/api", "/api/chat", "/fonts/cmunbx.ttf", "/manifest.webmanifest"]) {
			assert.ok(unstable_doesProxyMatch({ config, nextConfig: {}, url: origin + pathname }), pathname);
		}
		for (const pathname of ["/_next/static/chunks/app.js", "/_next/image"]) {
			assert.equal(unstable_doesProxyMatch({ config, nextConfig: {}, url: origin + pathname }), false, pathname);
		}
	});

	it("redirects pages to /login (with next) and answers API calls with 401", () => {
		withEnv(cloudEnv, () => {
			const page = proxy(new NextRequest(origin + "/chat/abc?x=1"));
			assert.equal(page.status, 307);
			assert.equal(page.headers.get("location"), origin + "/login?next=%2Fchat%2Fabc%3Fx%3D1");
			assert.equal(proxy(new NextRequest(origin + "/")).headers.get("location"), origin + "/login");
			const api = proxy(new NextRequest(origin + "/api/settings"));
			assert.equal(api.status, 401);
			assert.equal(proxy(new NextRequest(origin + "/api/settings", { method: "POST" })).status, 401);
		});
	});

	it("redirects to the public origin behind a trusted proxy", () => {
		withEnv({ ...cloudEnv, LH_TRUST_PROXY: "1" }, () => {
			const page = proxy(new NextRequest("http://10.0.0.2:3000/settings", { headers: { host: "10.0.0.2:3000", "x-forwarded-proto": "https", "x-forwarded-host": "lh.example.com" } }));
			assert.equal(page.headers.get("location"), "https://lh.example.com/login?next=%2Fsettings");
		});
	});

	it("lets the login page, its API and install metadata through", () => {
		withEnv(cloudEnv, () => {
			for (const pathname of ["/login", "/api/auth/login", "/api/auth/logout", "/manifest.webmanifest", "/fonts/cmunbx.ttf"]) {
				assert.equal(proxy(new NextRequest(origin + pathname)).headers.get("x-middleware-next"), "1", pathname);
			}
			assert.equal(cloudPublicPath("/fonts/../api/settings"), false);
			assert.equal(cloudPublicPath("/loginx"), false);
		});
	});

	it("passes signed-in requests through", () => {
		withEnv(cloudEnv, () => {
			const cookie = cookieFor();
			for (const pathname of ["/", "/chat/new", "/api/settings"]) {
				assert.equal(proxy(new NextRequest(origin + pathname, { headers: { cookie } })).headers.get("x-middleware-next"), "1", pathname);
			}
		});
	});

	it("leaves pages alone outside cloud mode", () => {
		withEnv({ LH_CLOUD: undefined, LH_DESKTOP_SERVER: undefined, LH_DESKTOP_API_SECRET: undefined }, () => {
			assert.equal(proxy(new NextRequest("http://localhost/chat/new")).headers.get("x-middleware-next"), "1");
		});
	});
});

describe("login and logout", () => {
	const loginRequest = (password: unknown, headers: Record<string, string> = {}) => new Request("http://lh.example.com/api/auth/login", {
		method: "POST",
		headers: { "content-type": "application/json", origin: "http://lh.example.com", ...headers },
		body: JSON.stringify({ password }),
	});

	it("sets a 90-day HttpOnly cookie on the right password", async () => {
		const response = await cloudLogin(loginRequest(PASSWORD), cloudEnv, new LoginRateLimiter());
		assert.equal(response.status, 200);
		const cookie = response.headers.get("set-cookie")!;
		assert.match(cookie, new RegExp(`^${SESSION_COOKIE}=v1\\.`));
		assert.match(cookie, /HttpOnly/);
		assert.match(cookie, /SameSite=Lax/);
		assert.match(cookie, new RegExp(`Max-Age=${SESSION_MAX_AGE_SECONDS}`));
		assert.doesNotMatch(cookie, /Secure/, "plain http (local testing) cannot carry a Secure cookie");
		assert.equal(verifySessionToken(sessionCookieValue(cookie.split(";")[0]!), cloudEnv), true);
	});

	it("marks the cookie Secure behind a trusted HTTPS proxy", async () => {
		const env = { ...cloudEnv, LH_TRUST_PROXY: "1" };
		const response = await cloudLogin(loginRequest(PASSWORD, { origin: "https://lh.example.com", "x-forwarded-proto": "https" }), env, new LoginRateLimiter());
		assert.equal(response.status, 200);
		assert.match(response.headers.get("set-cookie")!, /; Secure/);
	});

	it("refuses wrong passwords, cross-site posts and non-JSON", async () => {
		const limiter = new LoginRateLimiter();
		assert.equal((await cloudLogin(loginRequest("nope"), cloudEnv, limiter)).status, 401);
		assert.equal((await cloudLogin(loginRequest(PASSWORD, { origin: "https://evil.example" }), cloudEnv, limiter)).status, 403);
		const text = new Request("http://lh.example.com/api/auth/login", { method: "POST", body: PASSWORD, headers: { "content-type": "text/plain" } });
		assert.equal((await cloudLogin(text, cloudEnv, limiter)).status, 415);
	});

	it("is unavailable outside cloud mode and when misconfigured", async () => {
		assert.equal((await cloudLogin(loginRequest(PASSWORD), {}, new LoginRateLimiter())).status, 404);
		assert.equal((await cloudLogin(loginRequest(PASSWORD), { ...cloudEnv, LH_SESSION_SECRET: undefined }, new LoginRateLimiter())).status, 503);
	});

	it("rate-limits after 5 failures, even for the right password", async () => {
		const limiter = new LoginRateLimiter();
		for (let i = 0; i < LOGIN_MAX_FAILURES_PER_CLIENT; i++) assert.equal((await cloudLogin(loginRequest("nope"), cloudEnv, limiter)).status, 401);
		const blocked = await cloudLogin(loginRequest(PASSWORD), cloudEnv, limiter);
		assert.equal(blocked.status, 429);
		assert.ok(Number(blocked.headers.get("retry-after")) > 0);
	});

	it("logout clears the cookie", () => {
		const response = cloudLogout(new Request("http://lh.example.com/api/auth/logout", { method: "POST", headers: { origin: "http://lh.example.com" } }), cloudEnv);
		assert.equal(response.status, 200);
		assert.match(response.headers.get("set-cookie")!, /Max-Age=0/);
	});
});

describe("login rate limiter", () => {
	it("forgets failures after the window and on success", () => {
		let now = 0;
		const limiter = new LoginRateLimiter(() => now);
		for (let i = 0; i < LOGIN_MAX_FAILURES_PER_CLIENT; i++) limiter.recordFailure("a");
		assert.ok(limiter.retryAfter("a") > 0);
		assert.equal(limiter.retryAfter("b"), 0, "other clients are unaffected");
		now += LOGIN_WINDOW_MS + 1;
		assert.equal(limiter.retryAfter("a"), 0);
		limiter.recordFailure("a");
		limiter.recordSuccess("a");
		assert.equal(limiter.retryAfter("a"), 0);
	});

	it("caps total failures across all clients", () => {
		const limiter = new LoginRateLimiter(() => 0);
		for (let i = 0; i < LOGIN_MAX_FAILURES_GLOBAL; i++) limiter.recordFailure(`client-${i}`);
		assert.ok(limiter.retryAfter("fresh") > 0);
	});

	it("keys clients by the proxy-appended address only when trusted", () => {
		const request = new Request("http://x/", { headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.9" } });
		assert.equal(loginClientKey(request, {}), "direct");
		assert.equal(loginClientKey(request, { LH_TRUST_PROXY: "1" }), "203.0.113.9");
	});
});

describe("post-login destination", () => {
	it("keeps same-site paths and drops everything else", () => {
		assert.equal(safeNextPath("/chat/abc?x=1"), "/chat/abc?x=1");
		for (const value of [undefined, "", "https://evil.example", "//evil.example", "/\\evil.example", "/login", "javascript:alert(1)", "/.//evil.example", "/a/..//evil.example", "/./\\evil.example"]) {
			assert.equal(safeNextPath(value), "/", String(value));
		}
	});
});

describe("secrets stay in the server", () => {
	it("are stripped from CLI providers and the browser helper", () => {
		const env = { PATH: "/bin", LH_SESSION_SECRET: SECRET, LH_PASSWORD_HASH: PASSWORD_HASH, LH_VAPID_PRIVATE_KEY: "push-key", CLAUDE_CODE_OAUTH_TOKEN: "kept-for-the-cli" };
		const cli = externalCliEnv(env as unknown as NodeJS.ProcessEnv);
		const helper = browserServiceSpawnEnv(env);
		for (const name of CLOUD_SECRET_ENV) {
			assert.equal(cli[name], undefined, name);
			assert.equal(helper[name], undefined, name);
		}
		assert.equal(cli.CLAUDE_CODE_OAUTH_TOKEN, "kept-for-the-cli");
	});
});
