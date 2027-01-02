/** Settings → Reminders (docs/archive/night-plan.md, group B): the support probe,
 *  the key decoding, and each face of the section. */
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { applicationServerKey, isReminderAdmin, deviceLabel, reminderSupport, RemindersPanel, type SupportProbe } from "../components/settings/reminders-section.tsx";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15";
const probe = (p: Partial<SupportProbe>): SupportProbe => ({ userAgent: IPHONE, maxTouchPoints: 5, standalone: true, hasServiceWorker: true, hasPush: true, desktopApp: false, ...p });

describe("support", () => {
	it("iPhone: only the Home Screen app", () => {
		assert.equal(reminderSupport(probe({})), "supported");
		assert.equal(reminderSupport(probe({ standalone: false, hasPush: false })), "ios-safari-tab");
		assert.equal(reminderSupport(probe({ userAgent: MAC, maxTouchPoints: 5, standalone: false })), "ios-safari-tab", "iPad reports a Mac");
	});
	it("desktop browsers and the desktop app", () => {
		assert.equal(reminderSupport(probe({ userAgent: MAC, maxTouchPoints: 0, standalone: false })), "supported");
		assert.equal(reminderSupport(probe({ userAgent: MAC, maxTouchPoints: 0, desktopApp: true })), "desktop-app");
		assert.equal(reminderSupport(probe({ userAgent: MAC, maxTouchPoints: 0, hasPush: false })), "unsupported");
	});
	it("device labels", () => {
		assert.equal(deviceLabel(IPHONE, 5), "iPhone");
		assert.equal(deviceLabel(MAC, 5), "iPad");
		assert.equal(deviceLabel(MAC, 0), "Mac");
		assert.equal(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 0), "Windows PC");
	});
	it("decodes the base64url public key", () => {
		assert.deepEqual([...applicationServerKey("AQID_-8")], [1, 2, 3, 255, 239]);
	});
});

const noop = () => {};
const panel = (p: Partial<React.ComponentProps<typeof RemindersPanel>>) => renderToStaticMarkup(
	<RemindersPanel support="supported" server={{ configured: true, publicKey: "k" }} device={null} permission="default" busy={false} status={null}
		onTurnOn={noop} onTurnOff={noop} onTime={noop} onTest={noop} {...p} />,
);

describe("RemindersPanel", () => {
	it("push not set up on the server", () => {
		const html = panel({ server: { configured: false, publicKey: null } });
		assert.match(html, /data-testid="reminders-not-configured"/);
		assert.match(html, /LH_VAPID_PUBLIC_KEY/);
		assert.ok(!html.includes("reminders-turn-on"));
	});
	it("a Safari tab on iPhone explains the Home Screen app", () => {
		const html = panel({ support: "ios-safari-tab" });
		assert.match(html, /data-testid="reminders-ios-tab"/);
		assert.match(html, /Add to Home Screen/);
		assert.match(html, /asks for permission after that tap/);
		assert.ok(!html.includes("reminders-turn-on"));
	});
	it("off: the Turn on reminders button, and a note when blocked", () => {
		const html = panel({});
		assert.match(html, /data-testid="reminders-turn-on"[^>]*>Turn on reminders</);
		assert.ok(!html.includes("reminders-denied"));
		assert.match(panel({ permission: "denied" }), /data-testid="reminders-denied"/);
	});
	it("on: the switch, the time and the test button", () => {
		const html = panel({ device: { id: "d", time: "07:45", timeZone: "Europe/Paris", label: "iPhone" } });
		assert.match(html, /role="switch" aria-checked="true" aria-label="Reminders on this device"/);
		assert.match(html, /On for iPhone · Europe\/Paris/);
		assert.match(html, /type="time"[^>]*value="07:45"/);
		assert.match(html, /data-testid="reminders-test"/);
	});
	it("on: schedule a reminder, with the quick buttons and the list to cancel", () => {
		const html = panel({ device: { id: "d", time: "19:00", timeZone: "UTC", label: "iPhone", scheduled: [{ id: "s1", at: "2027-01-06T10:05:00.000Z", note: "Exam prep" }] } });
		for (const id of ["reminders-schedule-at", "reminders-schedule-note", "reminders-schedule-add", "reminders-schedule-in-1", "reminders-scheduled-list"]) assert.match(html, new RegExp(`data-testid="${id}"`));
		assert.match(html, /Exam prep/);
		assert.match(html, />Cancel</);
		assert.doesNotMatch(panel({ device: { id: "d", time: "19:00", timeZone: "UTC", label: "iPhone" } }), /reminders-scheduled-list/, "no list when none are scheduled");
	});
	it("Send test is for the admin only", () => {
		const on = { device: { id: "d", time: "19:00", timeZone: "UTC", label: "iPhone" } };
		assert.doesNotMatch(panel({ ...on, showTest: false }), /reminders-test"/);
		assert.match(panel({ ...on, showTest: true }), /reminders-test"/);
		assert.equal(isReminderAdmin({}), true, "single-user server");
		assert.equal(isReminderAdmin({ lhAccount: "raz", lhAccountAdmin: "1" }), true);
		assert.equal(isReminderAdmin({ lhAccount: "friend" }), false);
	});
	it("the desktop app points to the iPhone", () => {
		assert.match(panel({ support: "desktop-app" }), /Reminders go to your iPhone/);
	});
	it("status lines", () => {
		assert.match(panel({ status: { kind: "error", text: "Nope." } }), /role="status"[^>]*class="text-xs text-error">Nope\./);
	});
});
