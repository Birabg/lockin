"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { discardFocus, pauseFocus, resumeFocus, startFocus, stopFocus, type ActiveSession } from "@/app/actions/focus";
import { attachPhoto, attachTimelapse } from "@/app/actions/media";
import { saveClockStyle, saveScene } from "@/app/actions/scene";
import { FocusSetup } from "@/components/focus-setup";
import { StageBackdrop, StagePill, captureHandoff, stageStyle } from "@/components/focus-stage";
import { ImmersiveTimer, SessionStage } from "@/components/immersive-timer";
import { notifyFocusChange } from "@/components/focus-heartbeat";
import { YouTubeAudio, useAmbienceOnPage } from "@/components/music-panel";
import { endFocusMusic, holdFocusMusic, startFocusMusic } from "@/lib/ambience";
import { toast } from "@/components/toaster";
import { Icon } from "@/components/icon";
import { FloatingTimer, useFloatingWindow } from "@/components/floating-timer";
import { DEFAULT_CLOCK_STYLE, clockText, isClockStyle, resolveClockStyle, type ClockStyle } from "@/lib/clock-styles";
import { snapMinutes } from "@/lib/dial";
import { isSceneId, resolveScene } from "@/lib/scenes";
import {
  DEFAULT_POMODORO,
  GOAL_PROMPT_SEC,
  activeSeconds,
  clampPomodoro,
  focusOf,
  focusedSeconds,
  goalEndsAt,
  planSeconds,
  pomodoroOf,
  pomodoroPhase,
  remainingSeconds,
  sessionTiming,
  type Pomodoro,
} from "@/lib/session-math";
import { isFocusMode, type FocusMode } from "@/lib/focus-mode";
import { buildTimelapse, canRecordScreen, discardRecording, hasFrames, isRecording, startRecording, stopRecording } from "@/lib/timelapse";
import { uploadBlob } from "@/lib/upload";
import { useWakeLock } from "@/lib/use-wake-lock";
import { prefersReducedMotion } from "@/lib/motion";
import { formatClock, formatDuration } from "@/lib/time";
import { brand } from "@/lib/brand";

const SCENE_KEY = "lockin-scene";
const CLOCK_KEY = "lockin-clock-style";
const KEPT_GOING_KEY = "lockin-kept-going";
const MODE_KEY = "lockin-focus-mode";
const POMODORO_KEY = "lockin-pomodoro";
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const FADE_MS = 400;
/** Long enough for the lock to click shut and its pulse to play before the session takes over. */
const LOCK_MS = 600;
/** A little past the 620ms open from setup into the session view, so nothing else renders during it. */
const HANDOFF_MS = 700;

/** Focused seconds: pauses left out, and a Pomodoro's breaks too. */
const elapsedSeconds = (s: ActiveSession, now: number) => focusedSeconds(sessionTiming(s), new Date(now));

async function publishTimelapse(postId: string) {
  try {
    toast("Building your timelapse…");
    const video = await buildTimelapse();
    if (!video) return toast("Not enough footage for a timelapse", "error");
    await attachTimelapse(postId, await uploadBlob("timelapse", video));
    toast("Timelapse added to your post");
  } catch (e) {
    toast(e instanceof Error ? e.message : "Couldn't save the timelapse", "error");
  }
}

async function publishPhoto(postId: string, file: File) {
  try {
    const res = await attachPhoto(postId, await uploadBlob("photo", file));
    if (res.error) toast(res.error, "error");
    else toast("Photo added to your post");
  } catch (e) {
    toast(e instanceof Error ? e.message : "Couldn't save the photo", "error");
  }
}

const stateKey = (s: ActiveSession | null) => (s ? `${s.id}:${s.pausedSec}:${s.pausedAt}` : "");

type Props = {
  active: ActiveSession | null;
  todaySec: number;
  dailyGoalMin: number;
  liveCount: number;
  labels: string[];
  serverNow: number;
  savedSceneId: string | null;
  savedClockStyle: string;
  streak: number;
  timeZone: string;
  /** The mode picked from the Lock in menu, if the page was opened from it. */
  initialMode: FocusMode | null;
  /** A chapter from the study library this session is for, if the page was opened from one. */
  chapter: { id: string; title: string; bookId: string } | null;
};

export function TimerClient(props: Props) {
  const { active, todaySec, dailyGoalMin, liveCount, labels, serverNow, savedSceneId, savedClockStyle, streak, timeZone } = props;
  const router = useRouter();
  const [session, setSession] = useState<ActiveSession | null>(active);
  const [goal, setGoal] = useState(snapMinutes(active?.goalMin ?? 25)); // the dial has no 37 or 8h, and a running session keeps its own
  const chapter = active ? null : props.chapter; // a session already running keeps what it was for
  const [label, setLabel] = useState(active?.label ?? chapter?.title.slice(0, 40).trim() ?? "");
  const [now, setNow] = useState(serverNow); // same value on server and client, so hydration matches
  const [finishing, setFinishing] = useState(false);
  const [note, setNote] = useState("");
  const [share, setShare] = useState(true);
  const [photo, setPhoto] = useState<File | null>(null);
  const [record, setRecord] = useState(false);
  const [recordable, setRecordable] = useState(false);
  const [recording, setRecording] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const [sceneId, setSceneId] = useState(savedSceneId);
  const [clockStyle, setClockStyle] = useState(resolveClockStyle(savedClockStyle));
  const [error, setError] = useState<string | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [mounted, setMounted] = useState(false);
  // arriving at a running session opens straight into it, with no fade from the page
  const [fadeIn, setFadeIn] = useState(!active);
  const [keptGoing, setKeptGoing] = useState<string | null>(null);
  // a running Pomodoro comes back to Pomodoro when it ends
  const startedAs: FocusMode | null = active ? (pomodoroOf(active) ? "pomodoro" : "timelapse") : null;
  const [mode, setMode] = useState<FocusMode>(props.initialMode ?? startedAs ?? "timelapse");
  const [pomodoro, setPomodoro] = useState<Pomodoro>(DEFAULT_POMODORO);
  const [pending, start] = useTransition();

  const scene = resolveScene(sceneId);
  const timing = session ? sessionTiming(session) : null;
  const pomo = session ? pomodoroOf(session) : null;
  const ranSec = timing ? activeSeconds(timing, new Date(now)) : 0; // breaks included, pauses not
  const elapsed = session ? focusOf(session, ranSec) : 0;
  const paused = !!session?.pausedAt;
  const goalSec = (session?.goalMin ?? goal) * 60;
  const remaining = timing ? remainingSeconds(timing, new Date(now)) : goalSec;
  // how far past the goal: in focus on a timer, and in running time on a Pomodoro, whose breaks still move it along
  const over = session && pomo ? Math.max(0, ranSec - planSeconds(session)) : Math.max(0, -remaining);
  const reached = !!session && remaining <= 0;
  const overtime = reached && (keptGoing === session.id || over >= GOAL_PROMPT_SEC);
  const asking = reached && !overtime && !finishing;
  // a Pomodoro's clock counts down the round or break it's in, and carries on with the next ones after the goal
  const step = pomo ? pomodoroPhase(pomo, ranSec) : null;
  const stepLeft = step ? Math.max(0, Math.ceil(step.length - step.into)) : 0;
  const onBreak = !!step && step.kind !== "focus";
  const clock = step ? clockText(asking ? 0 : stepLeft, false) : clockText(remaining, overtime);
  const shownRemaining = step ? (asking ? 0 : stepLeft) : overtime ? remaining : Math.max(0, remaining);
  const shownTotal = step ? step.length : goalSec;
  const shownOvertime = !step && overtime;
  const running = !!session && !paused && (!reached || overtime);
  const endsAt = timing ? formatClock(goalEndsAt(timing), timeZone) : "";
  const roundOf = step && pomo ? `Round ${step.round}${step.round <= pomo.rounds ? ` of ${pomo.rounds}` : ""}` : "";
  const phase = paused
    ? "Paused"
    : step
      ? asking
        ? "All rounds done"
        : step.kind === "focus"
          ? roundOf
          : step.kind === "long"
            ? "Long break"
            : "Break"
      : overtime
        ? "Overtime"
        : reached
          ? "Goal reached"
          : "Locked In";
  const immersive = !!session && !minimized;
  const showOverlay = useStaysFor(immersive, FADE_MS);
  // todaySec already holds this session up to when the page was rendered, so only add what's come since
  const todayNow = todaySec + (session ? Math.max(0, elapsed - elapsedSeconds(session, serverNow)) : 0);
  const today = `Today ${formatDuration(todayNow)} of ${formatDuration(dailyGoalMin * 60)} goal`;
  const stepEnds = formatClock(new Date(now + stepLeft * 1000), timeZone);
  const caption =
    paused || asking
      ? today
      : step
        ? onBreak
          ? `Focus again at ${stepEnds} · ${today}`
          : // the plan's last round ends at the goal rather than in a break
            `${!reached && step.round === pomo?.rounds ? "Done" : "Break"} at ${stepEnds} · ${today}`
        : reached
          ? today
          : `Ends at ${endsAt} · ${today}`;

  // what the overlay keeps showing while it fades out after the session has gone
  const view = { remainingSec: shownRemaining, totalSec: shownTotal, running, phase, caption, overtime: shownOvertime, paused };
  const lastView = useRef({ ...view, label: session?.label ?? null });
  if (session) lastView.current = { ...view, label: session.label };

  const float = useFloatingWindow();
  useWakeLock(!!session);
  useAmbienceOnPage(() => !!session && !session.pausedAt);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!session) setMinimized(false);
  }, [session]);

  // the floating window only ever shows a running session
  const closeFloat = float.close;
  useEffect(() => {
    if (!session) closeFloat();
  }, [session, closeFloat]);

  // the nav is hidden from CSS, so nothing on the page loses its state
  useEffect(() => {
    if (!immersive) {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      return;
    }
    document.documentElement.dataset.immersive = "";
    return () => {
      delete document.documentElement.dataset.immersive;
    };
  }, [immersive]);

  useEffect(() => {
    setRecordable(canRecordScreen());
    setRecording(isRecording());
  }, []);

  // "Keep going" is kept per browser, so a refresh or a second tab doesn't ask again
  useEffect(() => {
    const read = () => {
      try {
        setKeptGoing(localStorage.getItem(KEPT_GOING_KEY));
      } catch {
        // it just asks again after a refresh
      }
    };
    read();
    window.addEventListener("storage", read);
    return () => window.removeEventListener("storage", read);
  }, []);

  function keepGoing() {
    if (!session) return;
    setKeptGoing(session.id);
    setFinishing(false);
    try {
      localStorage.setItem(KEPT_GOING_KEY, session.id);
    } catch {
      // it just asks again after a refresh
    }
  }

  // the account's choice wins, and this browser's copy covers anyone without one yet
  useEffect(() => {
    if (savedSceneId) return;
    try {
      const local = localStorage.getItem(SCENE_KEY);
      if (local && isSceneId(local)) setSceneId(local);
    } catch {
      // storage can be blocked, and the default scene is fine then
    }
  }, [savedSceneId]);

  // the same goes for the clock, where an account that never chose still has the default
  useEffect(() => {
    if (resolveClockStyle(savedClockStyle) !== DEFAULT_CLOCK_STYLE) return;
    try {
      const local = localStorage.getItem(CLOCK_KEY);
      if (local && isClockStyle(local)) setClockStyle(local);
    } catch {
      // storage can be blocked, and the ring is fine then
    }
  }, [savedClockStyle]);

  // the last mode and Pomodoro settings are kept per browser. A mode picked from the Lock in menu wins.
  const initialMode = props.initialMode;
  useEffect(() => {
    try {
      const saved = localStorage.getItem(MODE_KEY);
      if (initialMode) localStorage.setItem(MODE_KEY, initialMode);
      else if (!startedAs && isFocusMode(saved)) setMode(saved);
      const raw = localStorage.getItem(POMODORO_KEY);
      if (raw) setPomodoro(clampPomodoro(JSON.parse(raw)));
    } catch {
      // storage blocked or a bad value: the defaults are fine
    }
  }, [initialMode, startedAs]);

  function onPickMode(next: FocusMode) {
    setMode(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      // it just starts on Timelapse next time
    }
    // keep the address in step, so a refresh stays on the same mode
    const url = new URL(window.location.href);
    url.searchParams.set("mode", next);
    window.history.replaceState(window.history.state, "", url);
  }

  function onPickPomodoro(next: Pomodoro) {
    setPomodoro(next);
    try {
      localStorage.setItem(POMODORO_KEY, JSON.stringify(next));
    } catch {
      // the settings just reset next time
    }
  }

  function onPickClock(style: ClockStyle) {
    setClockStyle(style);
    try {
      localStorage.setItem(CLOCK_KEY, style);
    } catch {
      // still saved to the account below
    }
    saveClockStyle(style)
      .then((res) => res.error && toast(res.error, "error"))
      .catch(() => toast("Couldn't save your clock style", "error"));
  }

  function onPickScene(id: string) {
    setSceneId(id);
    try {
      localStorage.setItem(SCENE_KEY, id);
    } catch {
      // still saved to the account below
    }
    saveScene(id)
      .then((res) => res.error && toast(res.error, "error"))
      .catch(() => toast("Couldn't save your background", "error"));
  }

  // space finishes, escape backs out of wrapping up. Holding space to start lives with the dial.
  const keys = useRef({ onConfirmFinish, setFinishing, session, finishing, pending, immersive });
  keys.current = { onConfirmFinish, setFinishing, session, finishing, pending, immersive };
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const k = keys.current;
      if (k.immersive) return; // the immersive view has its own keys
      if (e.key === "Escape" && k.finishing) return k.setFinishing(false);
      if (e.code !== "Space" || e.repeat || k.pending || !k.session) return;
      if ((e.target as HTMLElement).closest("input, textarea, select, button, a")) return;
      e.preventDefault();
      if (!k.finishing) k.setFinishing(true);
      else k.onConfirmFinish();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // tick just after each of the session's own seconds, so the clock never skips one
  useEffect(() => {
    if (!session) return;
    const startMs = new Date(session.startedAt).getTime();
    let id: ReturnType<typeof setTimeout>;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      id = setTimeout(tick, 1000 - ((t - startMs) % 1000) + 5);
    };
    tick();
    return () => clearTimeout(id);
  }, [session]);

  // follow the server when the session changes elsewhere (another tab or device, or it timed out).
  // While wrapping up we keep it, so the note can still be saved.
  const serverState = stateKey(active);
  useEffect(() => {
    if (pending || finishing || serverState === stateKey(session)) return;
    if (session && !active) setError("That session ended in another tab or timed out. Your time up to then is saved.");
    setSession(active);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverState]);

  const hasSession = !!session;
  // the session ended, however it ended: the focus track goes with it
  useEffect(() => {
    if (!hasSession) endFocusMusic();
  }, [hasSession]);
  useEffect(() => {
    const time = !hasSession
      ? "Focus"
      : pomo
        ? asking
          ? "All rounds done"
          : `${clock} ${onBreak ? "break" : "focus"}`
        : overtime
          ? clock
          : reached
            ? "Goal reached"
            : `${clock} left`;
    document.title = `${time} · ${brand.name}`;
  }, [hasSession, overtime, reached, clock, now, pomo, asking, onBreak]); // on every tick, because Next puts its own title back when the page refreshes

  // the rest of the dashboard (heartbeat, nav, live counts) catches up in a refresh of its own, so a press never
  // waits on the whole dashboard re-rendering
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(refreshTimer.current), []);
  function refreshSoon(ms: number) {
    clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => router.refresh(), ms);
  }

  function onStart() {
    setError(null);
    setFadeIn(true);
    if ("Notification" in window && Notification.permission === "default") Notification.requestPermission();
    startFocusMusic(); // the hold just finished, still inside the press, so the browser lets it play
    start(async () => {
      try {
        if (record) {
          await startRecording().catch(() => toast("No screen shared, so this session won't have a timelapse"));
          setRecording(isRecording());
        }
        const lockPlayed = new Promise((done) => setTimeout(done, prefersReducedMotion() ? 0 : LOCK_MS));
        const [s] = await Promise.all([startFocus(goal, label, mode === "pomodoro" ? pomodoro : null, chapter?.id ?? null), lockPlayed]);
        setNow(Date.now());
        captureHandoff(); // where the time sits now, so the session view can open from it
        setSession(s);
        setDone(null);
        notifyFocusChange();
        refreshSoon(HANDOFF_MS); // after the session view has opened, not during it
      } catch (e) {
        endFocusMusic();
        setError(e instanceof Error ? e.message : "Couldn't start");
      }
    });
  }

  function onPickPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // so picking the same file again still fires
    if (!file) return;
    if (!PHOTO_TYPES.includes(file.type)) return toast("Pick a JPG, PNG or WebP image", "error");
    if (file.size > PHOTO_MAX_BYTES) return toast("That photo is over 5MB", "error");
    setPhoto(file);
  }

  function onConfirmFinish() {
    if (!session) return;
    setError(null);
    start(async () => {
      try {
        const res = await stopFocus(session.id, { share, note });
        setSession(null);
        setFinishing(false);
        setNote("");
        setPhoto(null);
        setDone(res.ok ? res.durationSec : null);
        if (!res.ok) setError("That session was already discarded.");
        if (res.ok && res.shareBlocked) toast(res.shareBlocked);
        stopRecording();
        setRecording(false);
        if (res.ok && res.postId && hasFrames()) void publishTimelapse(res.postId);
        else discardRecording();
        if (res.ok && res.postId && photo) void publishPhoto(res.postId, photo);
        notifyFocusChange();
        router.refresh();
      } catch {
        setError("Couldn't save the session. Check your connection and try again.");
      }
    });
  }

  function onTogglePause() {
    if (!session) return;
    setError(null);
    holdFocusMusic(!paused); // in the press, so resuming may play again
    start(async () => {
      try {
        const next = await (paused ? resumeFocus(session.id) : pauseFocus(session.id));
        setNow(Date.now());
        setSession(next);
        notifyFocusChange();
        refreshSoon(0);
      } catch {
        setError("Couldn't update the session. Check your connection and try again.");
      }
    });
  }

  function onDiscard() {
    if (!session || !confirmDiscard()) return;
    setError(null);
    start(async () => {
      try {
        await discardFocus(session.id);
        discardRecording();
        setRecording(false);
        setSession(null);
        setFinishing(false);
        notifyFocusChange();
        router.refresh();
      } catch {
        setError("Couldn't discard the session. Check your connection and try again.");
      }
    });
  }

  const wrapUp = (
    <>
      <p className="font-bold">Wrap up · {formatDuration(elapsed)}</p>
      <textarea
        aria-label="Note for your post"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={session?.label ?? "How did it go?"}
        rows={2}
        maxLength={280}
        className="stage-field"
      />
      <label className="flex items-center gap-2 text-sm font-semibold text-[var(--stage-muted)]">
        <input
          type="checkbox"
          checked={share}
          onChange={(e) => setShare(e.target.checked)}
          className="size-4 accent-[var(--stage-accent)]"
        />
        Share to the feed {elapsed < 60 && <span className="text-[var(--stage-faint)]">(sessions under 1 min aren’t posted)</span>}
      </label>
      {/* a post has one piece of media, and a recording already fills that */}
      {share && elapsed >= 60 && !recording && (
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--stage-muted)]">
          <label className="flex min-w-0 cursor-pointer items-center gap-2 hover:text-[var(--stage-text)]">
            <Icon name="image" size={18} />
            <span className="truncate">{photo ? photo.name : "Add a photo"}</span>
            <input type="file" accept={PHOTO_TYPES.join(",")} onChange={onPickPhoto} className="sr-only" />
          </label>
          {photo && (
            <button
              onClick={() => setPhoto(null)}
              aria-label="Remove photo"
              className="rounded-full p-1 hover:bg-[var(--stage-fill-hover)]"
            >
              <Icon name="close" size={18} />
            </button>
          )}
        </div>
      )}
      <div className="flex gap-2">
        <button onClick={reached ? keepGoing : () => setFinishing(false)} className="stage-btn">
          Keep going
        </button>
        <button onClick={onConfirmFinish} disabled={pending} className="stage-btn" data-tone="accent">
          Save session
        </button>
      </div>
    </>
  );

  const goalPrompt = (
    <>
      <div>
        <p className="font-bold">{pomo ? `All ${pomo.rounds} ${pomo.rounds === 1 ? "round" : "rounds"} done 🎯` : "Goal reached 🎯"}</p>
        <p className="text-sm text-[var(--stage-muted)]">
          You focused for {formatDuration(elapsed)}.{pomo && " Keep going for more rounds, or wrap up."}
        </p>
      </div>
      <div className="flex gap-2">
        <button onClick={keepGoing} className="stage-btn">
          Keep going
        </button>
        <button onClick={() => setFinishing(true)} className="stage-btn" data-tone="accent">
          Finish & save
        </button>
      </div>
    </>
  );

  const shared = {
    scene,
    clockStyle,
    ...lastView.current,
    recording,
    streak,
    liveCount,
    finishing,
    wrapUp,
    goalPrompt: asking ? goalPrompt : null,
    error,
    pending,
    onTogglePause,
    onFinish: () => setFinishing(true),
    onDiscard,
    onPickScene,
    onPickClock,
    floating: float.can ? { open: !!float.win, onToggle: float.toggle } : null,
  };

  return (
    <>
      <YouTubeAudio />
      {float.win && session && (
        <FloatingTimer
          win={float.win}
          mode={float.mode}
          onMode={float.setMode}
          scene={scene}
          clockStyle={clockStyle}
          clock={clock}
          label={session.label}
          phase={phase}
          caption={caption}
          streak={streak}
          remainingSec={shownRemaining}
          totalSec={shownTotal}
          running={running}
          paused={paused}
          overtime={shownOvertime}
          pending={pending}
          onTogglePause={onTogglePause}
          onFinish={() => setFinishing(true)}
        />
      )}
      {showOverlay &&
        (mounted ? (
          <ImmersiveTimer
            {...shared}
            timeZone={timeZone}
            now={now}
            leaving={!immersive}
            fadeIn={fadeIn}
            onCancelFinish={() => setFinishing(false)}
            onMinimize={() => {
              setMinimized(true);
              setFinishing(false);
            }}
          />
        ) : (
          // holds the screen until the portal can render, so the page never flashes first
          <div className="fixed inset-0 z-50 bg-black" />
        ))}

      {session && !immersive ? (
        <SessionStage
          {...shared}
          onExpand={() => {
            setFadeIn(true);
            setMinimized(false);
          }}
        />
      ) : session ? (
        // under the full screen view: the same backdrop, so it can open out from here without a seam
        <div aria-hidden style={stageStyle(scene)} className="focus-stage min-h-dvh">
          <StageBackdrop scene={scene} />
        </div>
      ) : (
        <FocusSetup
          scene={scene}
          mode={mode}
          onMode={onPickMode}
          pomodoro={pomodoro}
          onPomodoro={onPickPomodoro}
          goal={goal}
          onGoal={setGoal}
          label={label}
          onLabel={setLabel}
          labels={labels}
          liveCount={liveCount}
          todaySec={todaySec}
          dailyGoalMin={dailyGoalMin}
          serverNow={serverNow}
          timeZone={timeZone}
          starting={pending}
          onStart={onStart}
          clockStyle={clockStyle}
          onClockStyle={onPickClock}
          onPickScene={onPickScene}
          error={error}
          notice={
            done !== null ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <StagePill strong>
                  <Icon name="check" size={16} /> Logged {formatDuration(done)}
                </StagePill>
                {chapter && (
                  <Link href={`/dashboard/library/${chapter.bookId}#ch-${chapter.id}`}>
                    <StagePill>
                      <Icon name="cards" size={16} /> Flashcards for this chapter
                    </StagePill>
                  </Link>
                )}
              </div>
            ) : (
              chapter && (
                <StagePill className="max-w-[min(80vw,420px)]">
                  <Icon name="library" size={16} /> <span className="truncate">{chapter.title}</span>
                </StagePill>
              )
            )
          }
          settings={
            recordable ? (
              <label className="flex items-center gap-2 font-semibold text-[var(--stage-text)]">
                <input
                  type="checkbox"
                  checked={record}
                  onChange={(e) => setRecord(e.target.checked)}
                  className="size-4 accent-[var(--stage-accent)]"
                />
                Record a timelapse of my screen
              </label>
            ) : (
              <p className="text-[var(--stage-faint)]">This browser can’t record a timelapse of your screen.</p>
            )
          }
        />
      )}
    </>
  );
}

/** Stays true for a while after `show` turns off, so what it controls can fade out first. */
function useStaysFor(show: boolean, ms: number) {
  const [stay, setStay] = useState(show);
  useEffect(() => {
    if (show) return setStay(true);
    const id = setTimeout(() => setStay(false), ms);
    return () => clearTimeout(id);
  }, [show, ms]);
  return show || stay;
}

function confirmDiscard() {
  return window.confirm("Discard this session? It won't count toward your stats.");
}
