/**
 * Automatic updates for this fork's desktop builds (owner decision,
 * 2026-12-14): OFF. The baked feed (electron-builder.yml → publish) is the
 * original author's GitHub Releases; one update from it would replace this
 * fork's app — and its "Connect to server…" — with the official build.
 * Install a newer fork build by hand instead. Flip to true only if the feed
 * points at releases you publish yourself.
 */
module.exports = { UPDATES_ENABLED: false };
