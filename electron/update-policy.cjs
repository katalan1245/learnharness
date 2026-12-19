/**
 * Desktop updates for this fork (round 2 plan, part C): ON, from this fork's
 * own GitHub Releases (electron-builder.yml → publish → katalan1245).
 *
 * The Mac build is unsigned (no Apple developer account), and Squirrel.Mac
 * refuses to install an unsigned update. So on macOS the app only checks:
 * a newer version shows "available" and the button opens the release page,
 * where the learner downloads and installs it by hand. Windows and Linux
 * download and install automatically, as before.
 */
const RELEASES_URL = "https://github.com/katalan1245/learnharness/releases";

/** "manual" = notify and open the release page; "auto" = download + install. */
function installModeFor(platform) {
	return platform === "darwin" ? "manual" : "auto";
}

/** The release page for a version the feed reported; the list otherwise. */
function releasePageUrl(version) {
	return typeof version === "string" && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)
		? `${RELEASES_URL}/tag/v${version}`
		: `${RELEASES_URL}/latest`;
}

module.exports = { UPDATES_ENABLED: true, RELEASES_URL, installModeFor, releasePageUrl };
