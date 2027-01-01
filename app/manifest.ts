import type { MetadataRoute } from "next";

// Home-screen app (iPhone "Add to Home Screen"). The service worker
// (public/sw.js) is push-only, for the daily reminders: the server is the
// single source of truth, so nothing is cached for offline use.
export default function manifest(): MetadataRoute.Manifest {
	return {
		name: "Learning Harness",
		short_name: "LearnHarness",
		description: "A teacher agent with a memory — sessions, quizzes, and a knowledge graph of what you know.",
		start_url: "/",
		scope: "/",
		display: "standalone",
		background_color: "#141414",
		theme_color: "#141414",
		icons: [
			{ src: "/apple-icon.png", sizes: "180x180", type: "image/png" },
			{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
		],
	};
}
