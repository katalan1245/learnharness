import { SharedScreen } from "@/components/share/shared-screen";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
	const { code } = await params;
	return <SharedScreen code={code} />;
}
