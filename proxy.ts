import { NextResponse, type NextRequest } from "next/server";
import { apiRequestRefusal, CLOUD_SIGN_IN_REQUIRED, cloudAPIRefusal } from "./src/server/desktop-access.ts";
import { cloudMode, cloudPublicPath, effectiveOrigin } from "./src/server/cloud-auth.ts";

const noStore = { "Cache-Control": "no-store" };

function isApiPath(pathname: string): boolean {
	return pathname === "/api" || pathname.startsWith("/api/");
}

/** Cloud mode (LH_CLOUD=1) gates every page and API route behind the
 * password session; only the login page/API and install metadata are public.
 * Pages without a session redirect to /login on the origin the browser used
 * (X-Forwarded-* with LH_TRUST_PROXY=1), not the server's internal address. */
function cloudProxy(request: NextRequest) {
	const { pathname, search } = request.nextUrl;
	if (cloudPublicPath(pathname)) return NextResponse.next();
	const refusal = cloudAPIRefusal(request);
	if (!refusal) return NextResponse.next();
	if (isApiPath(pathname)) {
		return NextResponse.json({ error: refusal }, { status: refusal === CLOUD_SIGN_IN_REQUIRED ? 401 : 403, headers: noStore });
	}
	const method = request.method.toUpperCase();
	if (refusal === CLOUD_SIGN_IN_REQUIRED && (method === "GET" || method === "HEAD")) {
		const next = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
		const target = new URL(`/login${next}`, effectiveOrigin(request) ?? request.url);
		const response = NextResponse.redirect(target, 307);
		response.headers.set("Cache-Control", "no-store");
		return response;
	}
	return new NextResponse(refusal, { status: refusal === CLOUD_SIGN_IN_REQUIRED ? 401 : 403, headers: noStore });
}

/** Protects API methods, including SSE and spending/settings routes. The one
 * streamed document route enforces the identical all-method request policy
 * inside its handler, avoiding Next's silently truncated Proxy body clone.
 * No public callback or worker bypass: legitimate self-HTTP still needs the capability.
 * Pages pass through unless cloud mode is on. */
export function proxy(request: NextRequest) {
	if (cloudMode()) return cloudProxy(request);
	if (!isApiPath(request.nextUrl.pathname)) return NextResponse.next();
	const refusal = apiRequestRefusal(request);
	if (refusal) {
		return NextResponse.json(
			{ error: refusal },
			{ status: 403, headers: noStore },
		);
	}
	return NextResponse.next();
}

export const config = {
	// Keep /api itself covered; exempt only the exact streamed endpoints
	// (plugin documents, cloud uploads and backup restore), not the documents subtree or other
	// plugin routes; both apply the same request policy in their handlers. Pages are matched for
	// cloud mode; Next's own build assets are not. Must remain static literals.
	matcher: ["/api", "/api/((?!plugins/[^/]+/documents/markdown/?$|uploads/?$|backup/restore/?$).*)", "/((?!api/|api$|_next/).*)"],
};
