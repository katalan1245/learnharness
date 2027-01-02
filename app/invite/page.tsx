import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { behindFrontDoor, cloudMode, requestGatePassed } from "@/src/server";
import InviteForm from "./invite-form";

export const dynamic = "force-dynamic";

export const metadata = { title: "Join · LearnHarness" };

/** Accounts only (docs/accounts.md): the page an invite or password-reset
 *  link opens, behind the site password like every other page. The token
 *  rides in the URL's #fragment, so it never reaches a server log and
 *  survives the detour through the site-password page. */
export default async function InvitePage() {
	if (!cloudMode() || !behindFrontDoor()) redirect("/");
	if (!requestGatePassed(new Request("http://lh.invalid/", { headers: await headers() }))) redirect("/login?next=/invite");
	return <InviteForm />;
}
