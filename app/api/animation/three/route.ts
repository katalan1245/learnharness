import { threeSource } from "@/src/server";

export const runtime = "nodejs";

/** The bundled three.js for 3D teacher animations; the lesson card inlines
 *  it into the sandboxed frame (src/core/animation-runtime.ts). */
export function GET() {
	return new Response(threeSource(), {
		headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "private, max-age=86400" },
	});
}
