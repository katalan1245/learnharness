import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Source_Sans_3 } from "next/font/google";
import { connection } from "next/server";
import { cookies } from "next/headers";
import "katex/dist/katex.min.css";
import "./globals.css";
import { AppShell, SidebarProvider } from "@/components/sidebar";
import { ActivityProvider } from "@/components/activity-dock";
import { ServerEventsProvider } from "@/components/server-events";
import { AppearanceProvider } from "@/components/settings/appearance";
import UpdateBanner from "@/components/update-banner";
import { PluginsProvider } from "@/components/plugins";
import { cloudMode, readThemeBoot, requestAuthenticated } from "@/src/server";

// Chrome = JetBrains Mono, teaching prose = Source Sans 3, titles = CMU
// Serif (the bundled lh-cmu @font-face in globals.css — no CDN).
const ui = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains" });
const prose = Source_Sans_3({ subsets: ["latin"], variable: "--font-sans3" });

export const metadata: Metadata = {
	title: "Learning Harness",
	description: "A teacher agent with a memory — sessions, quizzes, and a knowledge graph of what you know.",
	// iPhone home-screen app: full screen, the app's background under a
	// translucent status bar (safe-area padding in globals.css keeps content clear).
	appleWebApp: { capable: true, title: "LearnHarness", statusBarStyle: "black-translucent" },
	// Next emits only mobile-web-app-capable; iOS before 16.4 reads the Apple name.
	other: { "apple-mobile-web-app-capable": "yes" },
};

// viewport-fit=cover lets the page reach under the notch and home indicator;
// env(safe-area-inset-*) is non-zero only there.
export const viewport: Viewport = { viewportFit: "cover" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
	// The theme is server-rendered — its class AND its color variables —
	// so no first frame ever shows the wrong theme. connection(): the
	// record and the theme files are per-machine disk state — without it a
	// prerendered route (settings) would bake the BUILD machine's record.
	await connection();
	const { appearance, theme, vars } = readThemeBoot();
	// Cloud mode without a session: Proxy has already redirected every other
	// page to /login, so this is the login page. Skip the app shell, whose
	// providers would open API streams that can only answer 401.
	if (cloudMode() && !requestAuthenticated(new Request("http://lh.invalid/", { headers: { cookie: (await cookies()).toString() } }))) {
		return (
			<html lang="en" className={`${theme.mode} ${ui.variable} ${prose.variable}`} style={vars as React.CSSProperties} suppressHydrationWarning>
				<body className="min-h-dvh antialiased">{children}</body>
			</html>
		);
	}
	return (
		<html
			lang="en"
			className={`${theme.mode} ${ui.variable} ${prose.variable}`}
			// Cloud mode (LH_CLOUD=1): attachments upload to the server (components/cloud-uploads.ts).
			data-lh-cloud={cloudMode() ? "1" : undefined}
			style={vars as React.CSSProperties}
			suppressHydrationWarning
		>
			<body className="min-h-dvh antialiased">
			{/* The notification channel rides OUTSIDE everything: sidebar, dock,
				 and pages all subscribe as the polls retire (push S3, 2026-10-02). */}
			<ServerEventsProvider>
				<PluginsProvider>
					<AppearanceProvider initialAppearance={appearance} initialTheme={theme}>
						<SidebarProvider>
							<ActivityProvider>
								<AppShell>{children}</AppShell>
							</ActivityProvider>
						</SidebarProvider>
					</AppearanceProvider>
				</PluginsProvider>
			</ServerEventsProvider>
			{/* Auto-update banner (Wave C): fixed card, Electron-only pushes. */}
			<UpdateBanner />
		</body>
		</html>
	);
}
