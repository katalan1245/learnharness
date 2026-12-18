/**
 * The bundled three.js for 3D teacher animations (vendor/three/three.min.js,
 * built by scripts/build-three-vendor.mjs). Read once and cached; the
 * animation maker inlines it into the frames it checks, and
 * GET /api/animation/three serves it to the lesson card.
 */
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../../config.ts";

export const THREE_VENDOR_FILE = path.join(/* turbopackIgnore: true */ ROOT, "vendor", "three", "three.min.js");

let cached: string | null = null;

export function threeSource(): string {
	cached ??= fs.readFileSync(/* turbopackIgnore: true */ THREE_VENDOR_FILE, "utf8");
	return cached;
}
