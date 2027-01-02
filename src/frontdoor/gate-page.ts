/**
 * The site-password page (docs/accounts.md): what anyone without the site
 * password sees, at every address, before any of the app is sent (not even
 * its sign-in page or scripts). One self-contained page: no app code, a
 * plain form, and a few lines that keep an invite link's #token across the
 * sign-in.
 */

const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="LearnHarness">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icon.svg">
<link rel="apple-touch-icon" href="/apple-icon.png">
<title>LearnHarness</title>
<style>
:root { color-scheme: dark light; --bg: #0c0c0e; --fg: #ececef; --muted: #9a9aa3; --field: #17171b; --line: #2a2a31; --accent: #6d5dfc; --error: #ff6b6b; }
@media (prefers-color-scheme: light) { :root { --bg: #fafafa; --fg: #18181b; --muted: #6b6b76; --field: #fff; --line: #dcdce2; --error: #c62828; } }
* { box-sizing: border-box; }
html, body { margin: 0; min-height: 100dvh; background: var(--bg); color: var(--fg); font: 16px/1.4 -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif; }
main { min-height: 100dvh; display: flex; align-items: center; justify-content: center; padding: 24px; }
form { width: 100%; max-width: 320px; display: flex; flex-direction: column; align-items: center; gap: 20px; }
img { width: 56px; height: 56px; }
h1 { margin: 0; font-size: 14px; font-weight: 500; color: var(--muted); }
input { width: 100%; height: 44px; padding: 0 12px; border-radius: 8px; border: 1px solid var(--line); background: var(--field); color: var(--fg); font-size: 16px; }
input:focus { outline: 2px solid var(--accent); outline-offset: 0; }
button { width: 100%; height: 44px; border: 0; border-radius: 8px; background: var(--fg); color: var(--bg); font-size: 15px; font-weight: 500; cursor: pointer; }
p { margin: 0; width: 100%; font-size: 14px; color: var(--error); }
</style>
</head>
<body>
<main>
<form method="post" action="/api/auth/site">
<img src="/icon.svg" alt="">
<h1>LearnHarness</h1>
<input type="password" name="password" autocomplete="current-password" placeholder="Site password" aria-label="Site password" autofocus required>
<input type="hidden" name="next" value="__NEXT__">
<input type="hidden" name="hash" value="__HASH__">
__ERROR__
<button type="submit">Continue</button>
</form>
</main>
<script>
var f = document.forms[0];
// Shown again after a wrong password, the page already holds where to go next.
if (!f.next.value && location.pathname.indexOf("/api/") !== 0) { f.next.value = location.pathname + location.search; f.hash.value = location.hash; }
</script>
</body>
</html>`;

function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function gatePage(error?: string, keep: { next?: string; hash?: string } = {}): string {
	const values: Record<string, string> = {
		__ERROR__: error ? `<p role="alert">${escapeHtml(error)}</p>` : "",
		__NEXT__: escapeHtml(keep.next ?? ""),
		__HASH__: escapeHtml(keep.hash ?? ""),
	};
	return PAGE.replace(/__(ERROR|NEXT|HASH)__/g, (name) => values[name] ?? "");
}

/** Install files iOS and browsers fetch without cookies. They hold only the app's name and icon. */
const ALWAYS_PUBLIC = new Set(["/manifest.webmanifest", "/icon.svg", "/apple-icon.png", "/favicon.ico", "/sw.js"]);

export function alwaysPublic(pathname: string): boolean {
	return ALWAYS_PUBLIC.has(pathname);
}
