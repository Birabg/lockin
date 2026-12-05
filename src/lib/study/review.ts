/*
 * Spaced repetition, after SM-2: each card has an ease and an interval. Getting it right stretches the
 * interval, missing it brings the card back in ten minutes and makes it a little harder from then on.
 */

export const GRADES = ["again", "hard", "good", "easy"] as const;
export type Grade = (typeof GRADES)[number];

export type CardSchedule = { intervalDays: number; ease: number; reps: number; lapses: number };

const MIN_EASE = 1.3;
const MAX_INTERVAL_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A missed card comes back this soon, in the same sitting. */
export const RELEARN_MS = 10 * 60 * 1000;

export const isGrade = (value: unknown): value is Grade => GRADES.includes(value as Grade);

/** The card's next schedule after a review graded `grade` at `now`. */
export function schedule(card: CardSchedule, grade: Grade, now: Date): CardSchedule & { due: Date } {
  if (grade === "again") {
    return {
      intervalDays: 0,
      ease: Math.max(MIN_EASE, card.ease - 0.2),
      reps: 0,
      lapses: card.lapses + 1,
      due: new Date(now.getTime() + RELEARN_MS),
    };
  }
  let interval: number;
  let ease = card.ease;
  if (grade === "hard") {
    interval = card.reps === 0 ? 1 : Math.max(1, card.intervalDays * 1.2);
    ease -= 0.15;
  } else if (grade === "good") {
    interval = card.reps === 0 ? 1 : card.reps === 1 ? 3 : card.intervalDays * card.ease;
  } else {
    interval = card.reps === 0 ? 3 : Math.max(4, card.intervalDays * card.ease * 1.3);
    ease += 0.15;
  }
  interval = Math.min(MAX_INTERVAL_DAYS, Math.round(interval * 10) / 10);
  return {
    intervalDays: interval,
    ease: Math.max(MIN_EASE, Math.round(ease * 100) / 100),
    reps: card.reps + 1,
    lapses: card.lapses,
    due: new Date(now.getTime() + interval * DAY_MS),
  };
}

/** "10m", "1d", "3d", "2mo": shown on each grade button, so you know what you're choosing. */
export function intervalLabel(card: CardSchedule, grade: Grade, now = new Date()) {
  const ms = schedule(card, grade, now).due.getTime() - now.getTime();
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const days = ms / DAY_MS;
  if (days < 30) return `${Math.round(days)}d`;
  if (days < 365) return `${Math.round(days / 30)}mo`;
  return `${Math.round((days / 365) * 10) / 10}y`;
}
