import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { cloudMode, requestAuthenticated, safeNextPath } from "@/src/server";
import LoginForm from "./login-form";

export const dynamic = "force-dynamic";

export const metadata = { title: "Sign in · LearnHarness" };

/** Cloud mode only (LH_CLOUD=1). Already signed in → straight to the app. */
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
	if (!cloudMode()) redirect("/");
	const cookieHeader = (await cookies()).toString();
	const { next } = await searchParams;
	const nextPath = safeNextPath(typeof next === "string" ? next : undefined);
	if (requestAuthenticated(new Request("http://lh.invalid/", { headers: { cookie: cookieHeader } }))) redirect(nextPath);
	return <LoginForm next={nextPath} />;
}
