import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PHONE_QUERY, phoneTabOf } from "@/components/phone/use-phone";

test("the phone breakpoint is Tailwind's md width, so max-md: CSS and usePhone agree", () => {
	assert.equal(PHONE_QUERY, "(width < 48rem)");
	const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
	assert.ok(css.includes("@media (width < 48rem)"), "the phone CSS uses the same query");
});

test("the phone home opens on Sessions; unknown tabs fall back to it", () => {
	assert.equal(phoneTabOf(null), "sessions");
	assert.equal(phoneTabOf(new URLSearchParams("")), "sessions");
	assert.equal(phoneTabOf(new URLSearchParams("tab=graph")), "graph");
	assert.equal(phoneTabOf(new URLSearchParams("tab=activity")), "activity");
	assert.equal(phoneTabOf(new URLSearchParams("tab=settings")), "sessions");
});

test("without matchMedia (server, test DOMs) usePhone reads as desktop", () => {
	const src = readFileSync(new URL("../components/phone/use-phone.ts", import.meta.url), "utf8");
	assert.match(src, /typeof window\.matchMedia === "function"/);
	assert.match(src, /useSyncExternalStore\(subscribe, \(\) => media\(\)\?\.matches \?\? false, \(\) => false\)/);
});
