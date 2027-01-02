// Types for scheduler.cjs, for the app's offline review page (components/offline-review).
export interface Schedule {
  due: number; stability: number; difficulty: number; elapsed_days: number;
  scheduled_days: number; reps: number; lapses: number; learning_steps: number;
  state: number; last_review: number | null; dueDay?: string;
}
export interface SchedulerSettings { retention?: number; learningSteps?: number[]; relearningSteps?: number[]; dayStart?: number }
export function createSchedule(now?: number): Schedule;
export function rate(schedule: Schedule, rating: number, now?: number, settings?: SchedulerSettings): Schedule;
export function preview(schedule: Schedule, now?: number, settings?: SchedulerSettings): Record<1 | 2 | 3 | 4, Schedule>;
export function chooseCue<T extends { latestRating?: number | null }>(cues: T[], random?: () => number): T | null;
export function studyDay(now: number, startHour?: number): string;
export function dayBounds(now: number, startHour?: number): { start: number; end: number };
export function isDue(schedule: Schedule, now?: number, startHour?: number): boolean;
