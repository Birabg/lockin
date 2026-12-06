"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { verifyGate } from "@/lib/email-verify";
import { hasBlockedWords } from "@/lib/moderation";
import { notifySessionStart } from "@/lib/notifications";
import { finishSession, reapStaleSessions } from "@/lib/sessions";
import { POMODORO_LIMITS, isExpired, pomodoroOf, type Pomodoro } from "@/lib/session-math";

async function me() {
  const user = await getCurrentUser();
  if (!user) throw new Error("Sign in to focus");
  return user;
}

export type ActiveSession = {
  id: string;
  startedAt: string;
  goalMin: number;
  label: string | null;
  pausedSec: number;
  pausedAt: string | null;
  /** The four Pomodoro settings, all null on a plain timer. */
  workMin: number | null;
  breakMin: number | null;
  longBreakMin: number | null;
  rounds: number | null;
};

type SessionRow = {
  id: string;
  startedAt: Date;
  goalMin: number;
  label: string | null;
  pausedSec: number;
  pausedAt: Date | null;
  workMin: number | null;
  breakMin: number | null;
  longBreakMin: number | null;
  rounds: number | null;
};

const toActive = (s: SessionRow): ActiveSession => ({
  id: s.id,
  startedAt: s.startedAt.toISOString(),
  goalMin: s.goalMin,
  label: s.label,
  pausedSec: s.pausedSec,
  pausedAt: s.pausedAt?.toISOString() ?? null,
  ...(pomodoroOf(s) ?? { workMin: null, breakMin: null, longBreakMin: null, rounds: null }),
});

const idSchema = z.string().min(1).max(64);
const startSchema = z.object({
  goalMin: z
    .number()
    .finite()
    .transform((n) => Math.min(Math.max(Math.round(n) || 25, 5), 12 * 60)),
  label: z.string().trim().max(40),
});
const setting = (key: keyof Pomodoro) => z.number().int().min(POMODORO_LIMITS[key].min).max(POMODORO_LIMITS[key].max);
const pomodoroSchema = z
  .object({ workMin: setting("workMin"), breakMin: setting("breakMin"), longBreakMin: setting("longBreakMin"), rounds: setting("rounds") })
  .nullable();
const stopSchema = z.object({ share: z.boolean(), note: z.string().trim().max(280) });

export async function getActiveSession(): Promise<ActiveSession | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  await reapStaleSessions(); // never hand back a session that's already dead
  const s = await db.focusSession.findUnique({ where: { activeKey: user.id } });
  return s ? toActive(s) : null;
}

/** Starts a session: a plain timer counting down `goalMin`, or a Pomodoro when one is given (its rounds then set the goal). */
export async function startFocus(
  goalMin: number,
  label: string,
  pomodoro: Pomodoro | null = null,
  chapterId: string | null = null,
): Promise<ActiveSession> {
  const input = startSchema.parse({ goalMin, label });
  const pomo = pomodoroSchema.parse(pomodoro);
  const chapter = chapterId === null ? null : idSchema.parse(chapterId);
  // clear out dead sessions alongside the sign-in check, so one that timed out doesn't hold the slot. A live one
  // is caught by the unique activeKey below and joined, which saves a lookup on every start.
  const [user] = await Promise.all([me(), reapStaleSessions()]);
  // a chapter from the study library, if it's one of theirs; anyone else's is dropped rather than failing the start
  const ownChapter = chapter && (await db.chapter.count({ where: { id: chapter, book: { userId: user.id } } })) ? chapter : null;
  try {
    const s = await db.focusSession.create({
      data: {
        userId: user.id,
        activeKey: user.id,
        label: input.label || null,
        chapterId: ownChapter,
        // a Pomodoro's goal is the focus it plans: every round, breaks left out
        ...(pomo ? { ...pomo, goalMin: pomo.workMin * pomo.rounds } : { goalMin: input.goalMin }),
      },
    });
    // followers hear about it after the reply, so the lock doesn't wait on them
    after(() => notifySessionStart(user.id, s.id).catch((e) => console.error("Session start notice failed", e)));
    // No revalidatePath here: it would re-render the whole dashboard into this reply, holding the lock shut
    // and then landing mid-animation. The timer refreshes the page itself once the session view has opened.
    return toActive(s);
  } catch (e) {
    // one is already running (another tab, or a double press): the unique activeKey stops a second, so join that one
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const winner = await db.focusSession.findUnique({ where: { activeKey: user.id } });
      if (winner) return toActive(winner);
    }
    throw e;
  }
}

/**
 * Called every ~30s from any dashboard page so others see you in "Locked In".
 * alive: false tells the client the session is over. An expired session can't be revived,
 * otherwise a laptop waking up would add the whole night to it.
 */
export async function heartbeat(sessionId: string) {
  const user = await me();
  const id = idSchema.parse(sessionId);
  const s = await db.focusSession.findFirst({ where: { id, userId: user.id, status: "ACTIVE" } });
  if (!s) return { alive: false, paused: false };
  if (isExpired(s)) {
    await finishSession(s, s.lastBeatAt, user.timeZone);
    return { alive: false, paused: false };
  }
  await db.focusSession.updateMany({ where: { id: s.id, status: "ACTIVE" }, data: { lastBeatAt: new Date() } });
  return { alive: true, paused: !!s.pausedAt };
}

export async function pauseFocus(sessionId: string): Promise<ActiveSession | null> {
  const user = await me();
  const id = idSchema.parse(sessionId);
  const now = new Date();
  await db.focusSession.updateMany({
    where: { id, userId: user.id, status: "ACTIVE", pausedAt: null },
    data: { pausedAt: now, lastBeatAt: now },
  });
  // like start and resume, the timer refreshes the page itself so this reply comes back fast
  const s = await db.focusSession.findFirst({ where: { id, userId: user.id, status: "ACTIVE" } });
  return s ? toActive(s) : null;
}

export async function resumeFocus(sessionId: string): Promise<ActiveSession | null> {
  const user = await me();
  const id = idSchema.parse(sessionId);
  const s = await db.focusSession.findFirst({ where: { id, userId: user.id, status: "ACTIVE" } });
  if (!s) return null;
  if (!s.pausedAt) return toActive(s);
  const now = new Date();
  const pausedFor = Math.max(0, Math.round((now.getTime() - s.pausedAt.getTime()) / 1000));
  await db.focusSession.updateMany({
    where: { id, status: "ACTIVE", pausedAt: s.pausedAt },
    data: { pausedAt: null, pausedSec: { increment: pausedFor }, lastBeatAt: now },
  });
  const fresh = await db.focusSession.findFirst({ where: { id, userId: user.id, status: "ACTIVE" } });
  return fresh ? toActive(fresh) : null;
}

export async function stopFocus(sessionId: string, opts: { share: boolean; note: string }) {
  const user = await me();
  const id = idSchema.parse(sessionId);
  const { share, note } = stopSchema.parse(opts);
  const s = await db.focusSession.findFirst({ where: { id, userId: user.id } });
  if (!s || s.status === "ABANDONED") return { ok: false as const };

  // A session that was already closed still gets its note and post, with the time it was credited.
  const durationSec =
    s.status === "ACTIVE" ? await finishSession(s, isExpired(s) ? s.lastBeatAt : new Date(), user.timeZone) : s.durationSec;

  let postId: string | null = null;
  const wantsPost = share && durationSec >= 60;
  // the session counts either way; only the post is held back, with the reason for the toast
  const shareBlocked: string | null = !wantsPost
    ? null
    : verifyGate(user)
      ? "Session saved. Verify your email to share sessions to the feed."
      : hasBlockedWords(note)
        ? "Session saved, but not shared. Let's keep the feed friendly: try different words next time."
        : null;
  if (wantsPost && !shareBlocked) {
    const body = note || s.label || "Session done";
    const post = await db.post.upsert({ where: { sessionId: s.id }, create: { userId: user.id, sessionId: s.id, body }, update: {} });
    postId = post.id;
  }
  revalidatePath("/dashboard", "layout");
  return { ok: true as const, durationSec, postId, shareBlocked };
}

export async function discardFocus(sessionId: string) {
  const user = await me();
  const id = idSchema.parse(sessionId);
  await db.focusSession.updateMany({
    where: { id, userId: user.id, status: "ACTIVE" },
    data: { status: "ABANDONED", endedAt: new Date(), durationSec: 0, pausedAt: null, activeKey: null },
  });
  revalidatePath("/dashboard", "layout");
}
