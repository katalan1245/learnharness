import { ExamPage } from "@/components/exams/exam-page";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	return <ExamPage id={id} />;
}
