// Bundles three.js into one minified script for teacher animations
// (src/core/animation-runtime.ts loads it into the sandboxed frame).
// Regenerate (three is not a project dependency; the bundle is committed):
//   npm install --no-save three@<version> && node scripts/build-three-vendor.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "vendor", "three");
const version = JSON.parse(fs.readFileSync(path.join(root, "node_modules", "three", "package.json"), "utf8")).version;
fs.mkdirSync(out, { recursive: true });
await build({
	stdin: { contents: 'export * from "three";', resolveDir: root, loader: "js" },
	bundle: true,
	minify: true,
	format: "iife",
	globalName: "THREE",
	target: "es2020",
	legalComments: "none",
	banner: { js: `/* three.js r${version.split(".")[1]} — MIT License, Copyright 2010-2025 three.js authors. See LICENSE. */` },
	outfile: path.join(out, "three.min.js"),
});
fs.copyFileSync(path.join(root, "node_modules", "three", "LICENSE"), path.join(out, "LICENSE"));
console.log(`three ${version} → vendor/three/three.min.js (${(fs.statSync(path.join(out, "three.min.js")).size / 1024).toFixed(0)} KB)`);
