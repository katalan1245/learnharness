"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeftIcon, ChevronRightIcon, ClockIcon, FlagIcon, Layers3Icon, LoaderCircleIcon, RotateCcwIcon, TargetIcon, Trash2Icon } from "lucide-react";
import { cn } from "@/lib/utils";
import { EXAM_QUESTION_COUNTS, examTimeLeft, formatClock, isAnswered, type Exam, type ExamQuestion, type QuestionGrade, type WeakSpot } from "@/src/core";
import { HostMarkdown } from "@/components/host-markdown";
import { usePhone } from "@/components/phone/use-phone";
import { useServerEvent } from "@/components/server-events";
import { changeExam, createExam, fetchExam, sourceLabel, type ExamChange } from "./exam-client";
import { ExamShell } from "./exam-shell";
import { WeakSpotList } from "./exams-screen";

const LETTERS = "ABCDEF";
const SAVE_DELAY_MS = 600;

/** One exam (docs/exams.md): waiting while it's written, the start screen,
 *  the timed test one question at a time, and the marked result. */
export function ExamPage({ id }: { id: string }) {
	const phone = usePhone();
	const router = useRouter();
	const [exam, setExam] = useState<Exam | null>(null);
	const [spots, setSpots] = useState<WeakSpot[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const reload = useCallback(() => {
		fetchExam(id).then((r) => { setExam(r.exam); setSpots(r.weakSpots); setError(null); }, (e: unknown) => setError(e instanceof Error ? e.message : "Couldn't load the exam."));
	}, [id]);
	useEffect(() => { reload(); }, [reload]);
	useServerEvent("exams-changed", (e) => { if (!e.examId || e.examId === id) reload(); });

	const act = useCallback(async (change: ExamChange) => {
		setActionError(null);
		try {
			const r = await changeExam(id, change);
			if (r.exam) setExam(r.exam);
			if (r.weakSpots) setSpots(r.weakSpots);
			return r;
		} catch (e) {
			setActionError(e instanceof Error ? e.message : "Something went wrong.");
			return null;
		}
	}, [id]);
	const run = async (change: ExamChange) => { if (busy) return null; setBusy(true); try { return await act(change); } finally { setBusy(false); } };
	const back = () => router.push("/exams");

	if (error) return <ExamShell phone={phone} title="Exam" onBack={back}><p role="alert" className="p-6 font-sans text-sm text-destructive">{error}</p></ExamShell>;
	if (!exam) return <ExamShell phone={phone} title="Exam" onBack={back}><p className="p-6 font-sans text-sm text-muted-foreground">Loading…</p></ExamShell>;

	if (exam.status === "in_progress") return <TakeExam exam={exam} phone={phone} onBack={back} act={act} onExam={setExam} actionError={actionError} />;

	return (
		<ExamShell phone={phone} title={exam.source.title} onBack={back} testid="exam-page">
			<div data-status={exam.status} data-testid="exam-body" className={cn("font-sans", phone ? "px-4 pt-4 pb-[calc(24px+env(safe-area-inset-bottom))]" : "px-8 pt-14 pb-12")}>
				<p className="lh-caption">{sourceLabel(exam.source)} exam · {exam.questionCount} questions · {exam.minutes} min</p>
				{!phone && <h1 className="mt-1 font-title text-[30px] leading-tight">{exam.source.title}</h1>}
				{exam.group && (
					<p data-testid="exam-group" className="mt-1.5 text-[13px] text-muted-foreground">
						From {exam.group.by || "a friend"} in <button type="button" onClick={() => router.push(`/groups/${encodeURIComponent(exam.group!.groupId)}`)} className="font-medium text-foreground underline-offset-2 hover:underline">{exam.group.groupName || "your study group"}</button>. If you share exam scores, the group sees your score once it's marked.
					</p>
				)}
				{actionError && <p role="alert" className="mt-3 text-sm text-destructive">{actionError}</p>}

				{exam.status === "generating" && <Waiting title={`Your tutor is writing ${exam.questionCount} questions…`} hint="This takes about a minute. You can leave this page; it carries on." />}
				{exam.status === "grading" && <Waiting title="Marking your answers…" hint={exam.timedOut ? "Time ran out, so your answers were handed in." : "Written answers are read by your tutor. This takes about a minute."} />}

				{exam.status === "failed" && (
					<div className="mt-6 lh-surface rounded-2xl p-5">
						<p className="text-[15px] font-semibold">{exam.submittedAt ? "Marking didn't finish" : "The exam couldn't be written"}</p>
						<p className="mt-1 text-[13.5px] text-muted-foreground">{exam.error}</p>
						<div className="mt-4 flex flex-wrap gap-2">
							<button type="button" data-testid="exam-retry" disabled={busy} onClick={() => void run({ action: "retry" })} className="lh-btn-accent flex h-10 items-center gap-2 rounded-lg px-4 text-[14px] font-medium disabled:opacity-50"><RotateCcwIcon className="size-4" />Try again</button>
							{!exam.submittedAt && <DeleteButton busy={busy} onDelete={async () => { if (await run({ action: "delete" })) router.push("/exams"); }} />}
						</div>
					</div>
				)}

				{exam.status === "ready" && (
					<div className="mt-6 lh-surface rounded-2xl p-5">
						<p className="text-[15px] font-semibold">Ready when you are</p>
						<ul className="mt-2 space-y-1 text-[14px] text-muted-foreground">
							<li>{exam.questions.filter((q) => q.kind === "choice").length} multiple choice and {exam.questions.filter((q) => q.kind === "short").length} written questions.</li>
							<li>You have {exam.minutes} minutes once you start. Your answers save as you go, on any device.</li>
							<li>When time runs out, what you've written is handed in.</li>
						</ul>
						<div className="mt-4 flex flex-wrap gap-2">
							<button type="button" data-testid="exam-start" disabled={busy} onClick={() => void run({ action: "start" })} className="lh-btn-accent flex h-10 items-center gap-2 rounded-lg px-5 text-[14px] font-medium disabled:opacity-50"><ClockIcon className="size-4" />Start the clock</button>
							<DeleteButton busy={busy} onDelete={async () => { if (await run({ action: "delete" })) router.push("/exams"); }} />
						</div>
					</div>
				)}

				{exam.status === "graded" && exam.result && (
					<Results exam={exam} spots={spots} phone={phone} busy={busy}
						onOpen={(href) => router.push(href)}
						onCards={() => run({ action: "cards" })}
						onAgain={async () => {
							setBusy(true);
							try { const next = await createExam(exam.source, EXAM_QUESTION_COUNTS.find((n) => n >= exam.questionCount) ?? 20, exam.minutes); router.push(`/exams/${next.id}`); }
							catch (e) { setActionError(e instanceof Error ? e.message : "Couldn't start a new exam."); setBusy(false); }
						}} />
				)}
			</div>
		</ExamShell>
	);
}

function Waiting({ title, hint }: { title: string; hint: string }) {
	return (
		<div data-testid="exam-waiting" className="mt-6 flex items-start gap-3 lh-surface rounded-2xl p-5">
			<LoaderCircleIcon className="mt-0.5 size-5 shrink-0 animate-spin text-[var(--lh-accent-ink)]" />
			<div><p className="text-[15px] font-semibold">{title}</p><p className="mt-1 text-[13.5px] text-muted-foreground">{hint}</p></div>
		</div>
	);
}

function DeleteButton({ busy, onDelete }: { busy: boolean; onDelete: () => void }) {
	return (
		<button type="button" data-testid="exam-delete" disabled={busy} onClick={() => { if (window.confirm("Delete this exam?")) onDelete(); }}
			className="lh-btn-quiet flex h-10 items-center gap-2 rounded-lg px-3.5 text-[14px] font-medium text-muted-foreground disabled:opacity-50"><Trash2Icon className="size-4" />Delete</button>
	);
}

// ─── Taking it ──────────────────────────────────────────────────────────────

/** The clock, ticking from the server's deadline. */
function useClock(exam: Exam): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 500); return () => window.clearInterval(t); }, []);
	return examTimeLeft(exam, now) ?? exam.minutes * 60_000;
}

function TakeExam({ exam, phone, onBack, act, onExam, actionError }: {
	exam: Exam; phone: boolean; onBack: () => void; act: (c: ExamChange) => Promise<{ exam?: Exam } | null>; onExam: (e: Exam) => void; actionError: string | null;
}) {
	const [index, setIndex] = useState(() => Math.max(0, exam.questions.findIndex((q) => !isAnswered(exam.answers[q.id], q))));
	const [drafts, setDrafts] = useState<Record<string, string>>({});
	const [handing, setHanding] = useState(false);
	const timers = useRef(new Map<string, number>());
	const left = useClock(exam);
	const q = exam.questions[index]!;

	const saveText = useCallback((questionId: string, text: string) => {
		const t = timers.current.get(questionId);
		if (t) window.clearTimeout(t);
		timers.current.delete(questionId);
		return act({ action: "answer", questionId, text });
	}, [act]);
	const flush = useCallback(async () => {
		const pending = [...timers.current.keys()];
		await Promise.all(pending.map((qid) => saveText(qid, drafts[qid] ?? "")));
	}, [drafts, saveText]);
	const typed = (questionId: string, text: string) => {
		setDrafts((d) => ({ ...d, [questionId]: text }));
		const t = timers.current.get(questionId);
		if (t) window.clearTimeout(t);
		timers.current.set(questionId, window.setTimeout(() => { void saveText(questionId, text); }, SAVE_DELAY_MS));
	};
	const handIn = useCallback(async () => {
		if (handing) return;
		setHanding(true);
		await flush();
		const r = await act({ action: "submit" });
		if (r?.exam) onExam(r.exam);
		else setHanding(false);
	}, [act, flush, handing, onExam]);

	// Time's up: hand in what's there.
	const handedByClock = useRef(false);
	useEffect(() => {
		if (left > 0 || handedByClock.current) return;
		handedByClock.current = true;
		void handIn();
	}, [left, handIn]);

	const answered = exam.questions.filter((x) => isAnswered(x.kind === "short" && drafts[x.id] !== undefined ? { text: drafts[x.id] } : exam.answers[x.id], x)).length;
	const go = (i: number) => { void flush(); setIndex(Math.min(exam.questions.length - 1, Math.max(0, i))); };
	const last = index === exam.questions.length - 1;
	const low = left <= 60_000;
	const clock = (
		<span data-testid="exam-clock" role="timer" aria-label={`Time left ${formatClock(left)}`}
			className={cn("flex h-8 items-center gap-1.5 rounded-full border px-3 font-mono text-[13px] font-semibold tabular-nums",
				low ? "border-destructive/50 bg-[color-mix(in_oklab,var(--destructive)_12%,transparent)] text-destructive" : "border-[var(--lh-hairline)] bg-card text-foreground")}>
			<ClockIcon className="size-3.5" />{formatClock(left)}
		</span>
	);

	const pick = (questionId: string, choice: number | null) => {
		const prev = exam.answers[questionId] ?? {};
		const next = { ...prev };
		if (choice === null) delete next.choice; else next.choice = choice;
		onExam({ ...exam, answers: { ...exam.answers, [questionId]: next } });
		void act({ action: "answer", questionId, choice });
	};

	const confirmHandIn = () => {
		const missing = exam.questions.length - answered;
		if (missing > 0 && !window.confirm(`${missing} question${missing === 1 ? " is" : "s are"} unanswered. Hand in anyway?`)) return;
		void handIn();
	};

	return (
		<ExamShell phone={phone} title={exam.source.title} onBack={onBack} right={clock} testid="exam-take"
			footer={
				<div className="flex items-center gap-2">
					<button type="button" aria-label="Previous question" disabled={index === 0} onClick={() => go(index - 1)} className="lh-btn-quiet flex size-10 items-center justify-center rounded-lg disabled:opacity-40"><ChevronLeftIcon className="size-5" /></button>
					<span className="flex-1 text-center font-mono text-[12.5px] text-muted-foreground tabular-nums">{answered}/{exam.questions.length} answered</span>
					{last ? (
						<button type="button" data-testid="exam-hand-in" disabled={handing} onClick={confirmHandIn} className="lh-btn-accent h-10 rounded-lg px-5 text-[14px] font-medium disabled:opacity-50">{handing ? "Handing in…" : "Hand in"}</button>
					) : (
						<button type="button" data-testid="exam-next" onClick={() => go(index + 1)} className="lh-btn-accent flex h-10 items-center gap-1 rounded-lg pl-4 pr-3 text-[14px] font-medium">Next<ChevronRightIcon className="size-4" /></button>
					)}
				</div>
			}>
			<div className={cn("font-sans", phone ? "px-4 pt-3 pb-6" : "px-8 pt-14 pb-8")}>
				{/* Question map: jump anywhere; answered are filled, flagged are marked. */}
				<div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Questions">
					{exam.questions.map((x, i) => {
						const done = isAnswered(x.kind === "short" && drafts[x.id] !== undefined ? { text: drafts[x.id] } : exam.answers[x.id], x);
						const flagged = exam.answers[x.id]?.flagged;
						return (
							<button key={x.id} type="button" role="tab" aria-selected={i === index} aria-label={`Question ${i + 1}${done ? ", answered" : ""}${flagged ? ", flagged" : ""}`} onClick={() => go(i)}
								className={cn("relative flex size-8 items-center justify-center rounded-lg border font-mono text-[12px] tabular-nums transition-colors",
									i === index ? "border-[var(--lh-accent)] ring-2 ring-[var(--lh-accent-soft)]" : "border-[var(--lh-hairline)]",
									done ? "bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)] font-semibold" : "text-muted-foreground")}>
								{i + 1}
								{flagged && <span aria-hidden="true" className="absolute -top-1 -right-1 size-2.5 rounded-full bg-warning" />}
							</button>
						);
					})}
				</div>
				{actionError && <p role="alert" className="mt-3 text-sm text-destructive">{actionError}</p>}

				<section key={q.id} data-testid="exam-question" data-kind={q.kind} className="mt-5 lh-surface rounded-2xl p-5">
					<div className="mb-2 flex items-center gap-2">
						<span className="font-mono text-[12px] text-muted-foreground">Question {index + 1} of {exam.questions.length} · {q.kind === "choice" ? "choose one" : "written answer"}</span>
						<span className="flex-1" />
						<button type="button" data-testid="exam-flag" aria-pressed={!!exam.answers[q.id]?.flagged} onClick={() => void act({ action: "answer", questionId: q.id, flagged: !exam.answers[q.id]?.flagged })}
							className={cn("flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium", exam.answers[q.id]?.flagged ? "text-warning" : "text-muted-foreground hover:text-foreground")}>
							<FlagIcon className="size-3.5" />{exam.answers[q.id]?.flagged ? "Flagged" : "Flag"}
						</button>
					</div>
					<div className="text-[15.5px] leading-relaxed"><HostMarkdown text={q.prompt} passiveLinks /></div>
					{q.kind === "choice" ? (
						<div role="radiogroup" className="mt-4 space-y-2">
							{q.options.map((opt, i) => {
								const picked = exam.answers[q.id]?.choice === i;
								return (
									<button key={i} type="button" role="radio" aria-checked={picked} data-testid="exam-option"
										onClick={() => pick(q.id, picked ? null : i)}
										className={cn("flex w-full items-start gap-3 rounded-xl border px-3.5 py-3 text-left text-[14.5px] transition-colors",
											picked ? "border-[var(--lh-accent-line)] bg-[var(--lh-accent-soft)]" : "border-[var(--lh-hairline)] hover:bg-foreground/[0.03] active:bg-foreground/[0.05]")}>
										<span className={cn("flex size-6 shrink-0 items-center justify-center rounded-full border font-mono text-[12px] font-semibold", picked ? "border-[var(--lh-accent)] bg-[var(--lh-accent)] text-background" : "border-[var(--lh-hairline)] text-muted-foreground")}>{LETTERS[i]}</span>
										<span className="min-w-0 flex-1 pt-0.5"><HostMarkdown text={opt} passiveLinks /></span>
									</button>
								);
							})}
						</div>
					) : (
						<textarea data-testid="exam-text" aria-label="Your answer" value={drafts[q.id] ?? exam.answers[q.id]?.text ?? ""} onChange={(e) => typed(q.id, e.target.value)} onBlur={() => { if (timers.current.has(q.id)) void saveText(q.id, drafts[q.id] ?? ""); }}
							rows={phone ? 6 : 7} maxLength={4000} placeholder="Write your answer. A few sentences is enough."
							className="mt-4 w-full resize-y rounded-xl border border-[var(--lh-hairline)] bg-background px-3.5 py-3 text-base leading-relaxed outline-none focus:border-[var(--lh-accent-line)] focus:ring-4 focus:ring-[var(--lh-accent-soft)]" />
					)}
				</section>
				{!last && <p className="mt-3 text-center text-[12.5px] text-muted-foreground">You can come back to any question before you hand in. <button type="button" onClick={confirmHandIn} className="font-medium text-foreground underline-offset-2 hover:underline">Hand in now</button></p>}
			</div>
		</ExamShell>
	);
}

// ─── Results ────────────────────────────────────────────────────────────────

function Results({ exam, spots, phone, busy, onOpen, onCards, onAgain }: {
	exam: Exam; spots: WeakSpot[]; phone: boolean; busy: boolean; onOpen: (href: string) => void; onCards: () => Promise<{ added?: number } | null>; onAgain: () => void;
}) {
	const result = exam.result!;
	const [cards, setCards] = useState<string | null>(exam.deckId ? "Missed questions are in your Flashcards." : null);
	const byId = new Map(result.grades.map((g) => [g.questionId, g]));
	const missed = exam.questions.filter((q) => (byId.get(q.id)?.score ?? 0) < 1).length;
	const tone = result.score >= 80 ? "var(--lh-success)" : result.score >= 50 ? "var(--lh-accent)" : "var(--destructive)";
	const used = exam.startedAt && exam.submittedAt ? Math.max(1, Math.round((Date.parse(exam.submittedAt) - Date.parse(exam.startedAt)) / 60_000)) : null;
	return (
		<div data-testid="exam-results">
			<div className={cn("relative mt-5 overflow-hidden rounded-2xl lh-surface shadow-[var(--lh-shadow-md)]", phone ? "p-4" : "p-6")}>
				<div aria-hidden="true" className="lh-aurora pointer-events-none absolute inset-0 opacity-80" />
				<div className="relative flex items-center gap-5">
					<div className="relative size-20 shrink-0" role="img" aria-label={`Score ${result.score} out of 100`}>
						<svg viewBox="0 0 36 36" className="size-20 -rotate-90"><circle cx="18" cy="18" r="15.5" fill="none" stroke="var(--lh-hairline)" strokeWidth="3" /><circle cx="18" cy="18" r="15.5" fill="none" stroke={tone} strokeWidth="3" strokeLinecap="round" strokeDasharray={`${(result.score / 100) * 97.4} 97.4`} /></svg>
						<span data-testid="exam-score" className="absolute inset-0 flex items-center justify-center font-title text-[24px] tabular-nums">{result.score}</span>
					</div>
					<div className="min-w-0">
						<p className="text-[13px] text-muted-foreground">{exam.questions.length - missed} of {exam.questions.length} fully right{used ? ` · ${used} of ${exam.minutes} min` : ""}{exam.timedOut ? " · time ran out" : ""}</p>
						{result.summary && <p className="mt-1 text-[14.5px] leading-relaxed">{result.summary}</p>}
					</div>
				</div>
				<div className="relative mt-4 flex flex-wrap gap-2">
					{missed > 0 && (
						<button type="button" data-testid="exam-cards" disabled={busy} onClick={async () => { const r = await onCards(); if (r && r.added !== undefined) setCards(`${r.added} card${r.added === 1 ? "" : "s"} added to the deck "Exam: ${exam.source.title}".`); }}
							className="lh-btn-quiet flex h-10 items-center gap-2 rounded-lg px-3.5 text-[14px] font-medium disabled:opacity-50"><Layers3Icon className="size-4" />Make flashcards from missed questions</button>
					)}
					<button type="button" data-testid="exam-again" disabled={busy} onClick={onAgain} className="lh-btn-quiet flex h-10 items-center gap-2 rounded-lg px-3.5 text-[14px] font-medium disabled:opacity-50"><RotateCcwIcon className="size-4" />New exam on this</button>
				</div>
				{cards && <p className="relative mt-2 text-[13px] text-muted-foreground">{cards}</p>}
			</div>

			{spots.length > 0 && (
				<section className="mt-6">
					<h2 className="mb-2.5 flex items-center gap-2 px-1 text-[15px] font-semibold"><TargetIcon className="size-4 text-[var(--lh-accent-ink)]" />Your weak spots</h2>
					<WeakSpotList spots={spots} onOpen={onOpen} showResolved />
				</section>
			)}

			<section className="mt-6">
				<h2 className="mb-2.5 px-1 text-[15px] font-semibold">Question by question</h2>
				<ol className="space-y-3">
					{exam.questions.map((q, i) => <ReviewItem key={q.id} n={i + 1} q={q} exam={exam} grade={byId.get(q.id)} />)}
				</ol>
			</section>
		</div>
	);
}

function ReviewItem({ n, q, exam, grade }: { n: number; q: ExamQuestion; exam: Exam; grade?: QuestionGrade }) {
	const score = grade?.score ?? 0;
	const a = exam.answers[q.id];
	const mark = score >= 1 ? "Right" : score > 0 ? `${Math.round(score * 100)}%` : "Missed";
	return (
		<li data-testid="exam-review" data-score={score} className="lh-surface rounded-2xl p-4">
			<div className="mb-1.5 flex items-center gap-2">
				<span className="font-mono text-[12px] text-muted-foreground">{n}. {q.topic}</span>
				<span className="flex-1" />
				<span className={cn("lh-pill", score >= 1 ? "lh-pill-success" : score > 0 ? "lh-pill-accent" : "lh-pill-muted")}>{mark}</span>
			</div>
			<div className="text-[14.5px] leading-relaxed"><HostMarkdown text={q.prompt} passiveLinks /></div>
			{q.kind === "choice" ? (
				<ul className="mt-2.5 space-y-1.5">
					{q.options.map((opt, i) => {
						const right = i === q.correct, picked = a?.choice === i;
						return (
							<li key={i} className={cn("flex items-start gap-2.5 rounded-lg border px-3 py-2 text-[13.5px]",
								right ? "border-[color-mix(in_oklab,var(--lh-success)_45%,transparent)] bg-[color-mix(in_oklab,var(--lh-success)_10%,transparent)]" : picked ? "border-destructive/40 bg-[color-mix(in_oklab,var(--destructive)_8%,transparent)]" : "border-transparent text-muted-foreground")}>
								<span className="shrink-0 font-mono text-[12px] font-semibold">{LETTERS[i]}</span>
								<span className="min-w-0 flex-1"><HostMarkdown text={opt} passiveLinks /></span>
								{picked && <span className="shrink-0 text-[11.5px] font-medium">your pick</span>}
							</li>
						);
					})}
				</ul>
			) : (
				<div className="mt-2.5 space-y-2 text-[13.5px]">
					<div className="rounded-lg border border-[var(--lh-hairline)] px-3 py-2"><p className="mb-0.5 text-[11.5px] font-medium text-muted-foreground">Your answer</p><p className="whitespace-pre-wrap">{a?.text?.trim() || "No answer"}</p></div>
					<div className="rounded-lg border border-[color-mix(in_oklab,var(--lh-success)_45%,transparent)] bg-[color-mix(in_oklab,var(--lh-success)_8%,transparent)] px-3 py-2"><p className="mb-0.5 text-[11.5px] font-medium text-muted-foreground">A full answer</p><HostMarkdown text={q.modelAnswer} passiveLinks /></div>
				</div>
			)}
			{grade?.feedback && q.kind === "short" && <p className="mt-2 text-[13.5px] leading-relaxed"><span className="font-medium">Feedback: </span>{grade.feedback}</p>}
			{q.explanation && <div className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground"><HostMarkdown text={q.explanation} passiveLinks /></div>}
		</li>
	);
}
