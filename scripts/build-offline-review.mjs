/** Builds the offline review page (docs/offline-review.md) into public/offline/,
 * a generated folder like public/plugin-authoring/. It is plain HTML, CSS and
 * one script, outside the Next.js bundles, so the service worker can keep it
 * on the device and show it without a connection. */
import { build } from "esbuild";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SRC = path.join(ROOT, "components", "offline-review");
const OUT = path.join(ROOT, "public", "offline");
const KATEX = path.join(ROOT, "node_modules", "katex", "dist");

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, "katex", "fonts"), { recursive: true });
await build({
	entryPoints: [path.join(SRC, "page.ts")],
	outfile: path.join(OUT, "review.js"),
	bundle: true, format: "esm", platform: "browser", target: ["es2022", "safari16"], minify: true, legalComments: "none",
});
fs.copyFileSync(path.join(SRC, "page.html"), path.join(OUT, "review.html"));
fs.copyFileSync(path.join(SRC, "page.css"), path.join(OUT, "review.css"));
fs.copyFileSync(path.join(KATEX, "katex.min.css"), path.join(OUT, "katex", "katex.min.css"));
// Browsers that run service workers all read woff2, the first source KaTeX lists.
for (const font of fs.readdirSync(path.join(KATEX, "fonts")).filter((f) => f.endsWith(".woff2"))) {
	fs.copyFileSync(path.join(KATEX, "fonts", font), path.join(OUT, "katex", "fonts", font));
}

const files = [];
(function walk(dir) {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) walk(full);
		else files.push("/" + path.relative(path.join(ROOT, "public"), full).split(path.sep).join("/"));
	}
})(OUT);
const hash = createHash("sha256");
for (const file of files) hash.update(file).update(fs.readFileSync(path.join(ROOT, "public", file)));
fs.writeFileSync(path.join(OUT, "files.json"), JSON.stringify({ version: hash.digest("hex").slice(0, 16), files }));
console.log(`Built the offline review page: ${files.length} files in public/offline/`);
