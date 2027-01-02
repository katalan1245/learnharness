import type { Metadata, Viewport } from "next";
import { Geist_Mono, Inter, JetBrains_Mono, Newsreader, Nunito, Nunito_Sans, Plus_Jakarta_Sans, Schibsted_Grotesk } from "next/font/google";
import { connection } from "next/server";
import { headers } from "next/headers";
import "katex/dist/katex.min.css";
import "./globals.css";
import { AppShell, SidebarProvider } from "@/components/sidebar";
import { ActivityProvider } from "@/components/activity-dock";
import { ServerEventsProvider } from "@/components/server-events";
import { AppearanceProvider } from "@/components/settings/appearance";
import UpdateBanner from "@/components/update-banner";
import { RecordingSign } from "@/components/recording-sign";
import { PluginsProvider } from "@/components/plugins";
import { OfflineReviewSignedOut, OfflineReviewSync } from "@/components/offline-review-sync";
import { cloudMode, readThemeBoot, requestAccount, requestAuthenticated } from "@/src/server";

// The Sleek fonts (the default look and every color preset): Inter with its
// optical-size axis for titles, chrome and prose, Geist Mono for code, key
// hints and numbers. JetBrains Mono is the Editorial/Friendly code face and
// a selectable reading font. It is not preloaded: Sleek never uses it, so
// preloading cost every cold load 40 KB; a look that uses it fetches it.
const inter = Inter({ subsets: ["latin"], axes: ["opsz"], variable: "--font-inter" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });
const jetbrains = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains", preload: false });
// The other looks' fonts (core/themes.ts EDITORIAL_FONTS, FRIENDLY_FONTS).
// Not preloaded: a browser downloads them only when a look uses them.
const grotesk = Schibsted_Grotesk({ subsets: ["latin"], style: ["normal", "italic"], variable: "--font-schibsted", preload: false });
const newsreader = Newsreader({ subsets: ["latin"], style: ["normal", "italic"], axes: ["opsz"], variable: "--font-newsreader", preload: false });
const nunito = Nunito({ subsets: ["latin"], variable: "--font-nunito", preload: false });
const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-jakarta", preload: false });
const nunitoSans = Nunito_Sans({ subsets: ["latin"], variable: "--font-nunito-sans", preload: false });
const fontVars = [inter, mono, jetbrains, grotesk, newsreader, nunito, jakarta, nunitoSans].map((f) => f.variable).join(" ");

export const metadata: Metadata = {
	title: "Learning Harness",
	description: "A teacher agent with a memory — sessions, quizzes, and a knowledge graph of what you know.",
	// iPhone home-screen app: an opaque black status bar. With
	// "black-translucent" iOS 26 (iPhone 17) ends the app a status
	// bar's height above the screen bottom and draws nothing there, so the tab
	// bar floated over an empty band. iOS reads this once, when the app is
	// added to the Home Screen: remove and re-add the icon after changing it.
	appleWebApp: { capable: true, title: "LearnHarness", statusBarStyle: "black" },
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
	// The request's own headers: behind the accounts front door the session is its header, not the cookie.
	const requestHeaders = await headers();
	const signedInRequest = new Request("http://lh.invalid/", { headers: requestHeaders });
	if (cloudMode() && !requestAuthenticated(signedInRequest)) {
		return (
			<html lang="en" className={`${theme.mode} ${fontVars}`} style={vars as React.CSSProperties} suppressHydrationWarning>
				<body className="min-h-dvh antialiased">{children}<OfflineReviewSignedOut /></body>
			</html>
		);
	}
	const account = requestAccount(signedInRequest);
	return (
		<html
			lang="en"
			className={`${theme.mode} ${fontVars}`}
			// Cloud mode (LH_CLOUD=1): attachments upload to the server (components/cloud-uploads.ts).
			data-lh-cloud={cloudMode() ? "1" : undefined}
			// Accounts (docs/accounts.md): who is signed in, for Settings → Account.
			data-lh-account={account?.username || undefined}
			data-lh-account-admin={account?.admin ? "1" : undefined}
			data-lh-account-owner={account?.owner ? "1" : undefined}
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
			{/* Dictation: a Stop in reach when the composer's own is hidden. */}
			<RecordingSign />
			{/* Offline card review (docs/offline-review.md): the web app only. */}
			{cloudMode() && <OfflineReviewSync />}
		</body>
		</html>
	);
}
