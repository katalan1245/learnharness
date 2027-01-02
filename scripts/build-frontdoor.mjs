/**
 * build-frontdoor.mjs — bundle the accounts front door (src/frontdoor/) into
 * one file beside the standalone server.js: .next/standalone/frontdoor.mjs.
 * It only uses Node built-ins, so nothing else needs to ship with it.
 */
import * as path from "node:path";
import { build } from "esbuild";

const ROOT = path.resolve(import.meta.dirname, "..");
const out = process.argv[2] ?? path.join(ROOT, ".next", "standalone", "frontdoor.mjs");

await build({
	entryPoints: [path.join(ROOT, "src", "frontdoor", "main.ts")],
	outfile: out,
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	packages: "external",
	logLevel: "info",
	banner: { js: "// LearnHarness accounts front door. Built by scripts/build-frontdoor.mjs." },
});
