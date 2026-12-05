import { describe, expect, it } from "vitest";
import { RELEARN_MS, intervalLabel, schedule, type CardSchedule } from "./review";

const NEW: CardSchedule = { intervalDays: 0, ease: 2.5, reps: 0, lapses: 0 };
const now = new Date("2026-12-01T12:00:00Z");
const daysAfter = (d: Date) => (d.getTime() - now.getTime()) / 86_400_000;

describe("schedule", () => {
  it("brings a missed card back in ten minutes and makes it harder", () => {
    const next = schedule({ intervalDays: 10, ease: 2.5, reps: 4, lapses: 0 }, "again", now);
    expect(next.due.getTime() - now.getTime()).toBe(RELEARN_MS);
    expect(next).toMatchObject({ intervalDays: 0, reps: 0, lapses: 1, ease: 2.3 });
  });

  it("steps a new card through 1 day, then 3, then its ease", () => {
    const first = schedule(NEW, "good", now);
    expect(daysAfter(first.due)).toBe(1);
    const second = schedule(first, "good", now);
    expect(second.intervalDays).toBe(3);
    const third = schedule(second, "good", now);
    expect(third.intervalDays).toBe(7.5);
    expect(third.reps).toBe(3);
  });

  it("goes further on easy and less far on hard", () => {
    const card: CardSchedule = { intervalDays: 10, ease: 2.5, reps: 3, lapses: 0 };
    const hard = schedule(card, "hard", now);
    const good = schedule(card, "good", now);
    const easy = schedule(card, "easy", now);
    expect(hard.intervalDays).toBeLessThan(good.intervalDays);
    expect(good.intervalDays).toBeLessThan(easy.intervalDays);
    expect(hard.ease).toBe(2.35);
    expect(easy.ease).toBe(2.65);
  });

  it("never lets ease fall below 1.3 or the interval pass a year", () => {
    expect(schedule({ intervalDays: 0, ease: 1.3, reps: 0, lapses: 9 }, "again", now).ease).toBe(1.3);
    expect(schedule({ intervalDays: 300, ease: 2.5, reps: 9, lapses: 0 }, "easy", now).intervalDays).toBe(365);
  });
});

describe("intervalLabel", () => {
  it("names what each button does", () => {
    expect(intervalLabel(NEW, "again", now)).toBe("10m");
    expect(intervalLabel(NEW, "good", now)).toBe("1d");
    expect(intervalLabel(NEW, "easy", now)).toBe("3d");
    expect(intervalLabel({ intervalDays: 40, ease: 2.5, reps: 5, lapses: 0 }, "good", now)).toBe("3mo");
  });
});
