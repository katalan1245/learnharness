import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { behindFrontDoor, cloudMode, requestAuthenticated, requestGatePassed, safeNextPath } from "@/src/server";
import LoginForm from "./login-form";

export const dynamic = "force-dynamic";

export const metadata = { title: "Sign in · LearnHarness" };

/** Cloud mode only (LH_CLOUD=1). Already signed in → straight to the app.
 *  With accounts (docs/accounts.md) this is two steps: the site password
 *  first, then the personal username and password. */
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
	if (!cloudMode()) redirect("/");
	const { next } = await searchParams;
	const nextPath = safeNextPath(typeof next === "string" ? next : undefined);
	const request = new Request("http://lh.invalid/", { headers: await headers() });
	if (requestAuthenticated(request)) redirect(nextPath);
	return <LoginForm next={nextPath} accounts={behindFrontDoor() && requestGatePassed(request)} />;
}
