import { requireUser } from "@/lib/auth";
import { getActiveSession } from "@/app/actions/focus";
import { getFocusingNow, getStreak, getTodaySeconds, getTopLabels } from "@/lib/queries";
import { isFocusMode } from "@/lib/focus-mode";
import { getChapter } from "@/lib/study/library";
import { TimerClient } from "./timer-client";

export const metadata = { title: "Focus" };

export default async function TimerPage({ searchParams }: { searchParams: Promise<{ mode?: string; chapter?: string }> }) {
  const { mode: param, chapter: chapterId } = await searchParams;
  // Timelapse or Pomodoro, picked from the Lock in menu
  const mode = isFocusMode(param) ? param : null;
  const query = new URLSearchParams({ ...(mode && { mode }), ...(chapterId && { chapter: chapterId }) }).toString();
  const user = await requireUser(query ? `/dashboard/timer?${query}` : "/dashboard/timer");
  const [active, todaySec, live, streak, labels, chapter] = await Promise.all([
    getActiveSession(),
    getTodaySeconds(user),
    getFocusingNow(0),
    getStreak(user),
    getTopLabels(user.id),
    // a chapter from the study library to focus on, when the page was opened from it
    chapterId ? getChapter(user.id, chapterId.slice(0, 64)) : null,
  ]);
  return (
    // the focus stage owns the whole screen: no top bar or dock here
    <div>
      <TimerClient
        active={active}
        todaySec={todaySec}
        dailyGoalMin={user.dailyGoalMin}
        liveCount={live.count}
        labels={labels}
        serverNow={Date.now()}
        savedSceneId={user.sceneId}
        savedClockStyle={user.clockStyle}
        streak={streak.current}
        timeZone={user.timeZone}
        initialMode={mode}
        chapter={chapter && { id: chapter.id, title: chapter.title, bookId: chapter.bookId }}
      />
    </div>
  );
}
