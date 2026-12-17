/** HTTP handlers for the cloud-mode password login (LH_CLOUD=1). */
import {
	clearedSessionCookie,
	cloudConfigError,
	cloudMode,
	createSessionToken,
	effectiveHost,
	effectiveOrigin,
	loginClientKey,
	loginRateLimiter,
	requestIsHttps,
	sessionCookie,
	verifyPassword,
	type LoginRateLimiter,
} from "./cloud-auth.ts";
import { browserHostAllowed } from "./desktop-access.ts";
import { CustomBodyLimitError, readBoundedJson } from "./custom-provider-body.ts";

type Env = Record<string, string | undefined>;
const MAX_PASSWORD_LENGTH = 1024;

function json(body: object, status = 200, headers: Record<string, string> = {}): Response {
	return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

/** Login/logout are cookie writes: same Host/origin rules as the API. */
function requestRefusal(request: Request, env: Env): string | undefined {
	if (!browserHostAllowed(effectiveHost(request, env), env)) return "This host name is not allowed. Add it to LH_ALLOWED_HOSTS.";
	const site = request.headers.get("sec-fetch-site");
	const origin = request.headers.get("origin");
	if ((site !== null && site !== "same-origin") || (origin !== null && origin !== effectiveOrigin(request, env))) {
		return "Cross-site sign-in is not allowed.";
	}
}

export async function cloudLogin(request: Request, env: Env = process.env, limiter: LoginRateLimiter = loginRateLimiter()): Promise<Response> {
	if (!cloudMode(env)) return json({ error: "Sign-in is only used in cloud mode." }, 404);
	const configError = cloudConfigError(env);
	if (configError) return json({ error: "The server's cloud sign-in is not configured." }, 503);
	const refusal = requestRefusal(request, env);
	if (refusal) return json({ error: refusal }, 403);
	if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return json({ error: "Expected JSON." }, 415);

	const key = loginClientKey(request, env);
	const wait = limiter.retryAfter(key);
	if (wait > 0) return json({ error: "Too many attempts. Try again later." }, 429, { "Retry-After": String(wait) });

	let password: unknown;
	try {
		const body = await readBoundedJson(request, 4 * 1024);
		password = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>).password : undefined;
	} catch (error) {
		if (error instanceof CustomBodyLimitError) return json({ error: "Request too large." }, 413);
		return json({ error: "Invalid request." }, 400);
	}
	if (typeof password !== "string" || !password || password.length > MAX_PASSWORD_LENGTH) {
		limiter.recordFailure(key);
		return json({ error: "Wrong password." }, 401);
	}
	if (!(await verifyPassword(password, env.LH_PASSWORD_HASH!))) {
		limiter.recordFailure(key);
		return json({ error: "Wrong password." }, 401);
	}
	limiter.recordSuccess(key);
	return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(createSessionToken(env), requestIsHttps(request, env)) });
}

export function cloudLogout(request: Request, env: Env = process.env): Response {
	if (!cloudMode(env)) return json({ error: "Sign-out is only used in cloud mode." }, 404);
	const refusal = requestRefusal(request, env);
	if (refusal) return json({ error: refusal }, 403);
	return json({ ok: true }, 200, { "Set-Cookie": clearedSessionCookie(requestIsHttps(request, env)) });
}
