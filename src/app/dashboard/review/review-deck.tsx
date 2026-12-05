"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { reviewCard } from "@/app/actions/study";
import { toast } from "@/components/toaster";
import { btnGhost, btnPrimary } from "@/components/ui";
import { GRADES, intervalLabel, schedule, type CardSchedule, type Grade } from "@/lib/study/review";

type Card = { id: string; front: string; back: string; source: string; schedule: CardSchedule };

const GRADE_LABEL: Record<Grade, string> = { again: "Again", hard: "Hard", good: "Good", easy: "Easy" };

/** One card at a time: think of the answer, reveal it, then say how well you knew it. */
export function ReviewDeck({ cards }: { cards: Card[] }) {
  const [queue, setQueue] = useState(cards);
  const [revealed, setRevealed] = useState(false);
  const [done, setDone] = useState(0);
  const [now, setNow] = useState<Date | null>(null); // set after mount, so the interval labels don't break hydration
  const card = queue[0];

  useEffect(() => setNow(new Date()), [card?.id]);

  function grade(g: Grade) {
    if (!card) return;
    // a missed card comes back at the end of this session, as well as being due again soon
    const next = { ...card, schedule: schedule(card.schedule, g, new Date()) };
    setQueue((q) => (g === "again" ? [...q.slice(1), next] : q.slice(1)));
    if (g !== "again") setDone((n) => n + 1);
    setRevealed(false);
    reviewCard(card.id, g).catch(() => toast("Couldn’t save that review", "error"));
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.metaKey || e.ctrlKey) return;
      if (!revealed && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        setRevealed(true);
      } else if (revealed && ["1", "2", "3", "4"].includes(e.key)) {
        grade(GRADES[Number(e.key) - 1]);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!card) {
    return (
      <div className="panel flex flex-col items-center gap-2 px-6 py-12 text-center">
        <p className="text-lg font-extrabold">Done for now</p>
        <p className="text-sm text-muted">
          You reviewed {done} {done === 1 ? "card" : "cards"}. They’ll come back when you’re about to forget them.
        </p>
        <Link href="/dashboard/library" className={`${btnPrimary} mt-3 h-11`}>
          Back to library
        </Link>
      </div>
    );
  }

  return (
    <div>
      <p className="mb-2 flex justify-between text-[13px] font-bold text-muted">
        <span className="truncate pr-3">{card.source}</span>
        <span className="shrink-0 tabular-nums">{queue.length} left</span>
      </p>
      <div className="panel flex min-h-[280px] flex-col p-6" aria-live="polite">
        <p className="text-lg leading-relaxed font-bold whitespace-pre-wrap">{card.front}</p>
        {revealed && (
          <>
            <hr className="my-5 border-border" />
            <p className="leading-relaxed whitespace-pre-wrap">{card.back}</p>
          </>
        )}
      </div>

      <div className="mt-4">
        {revealed ? (
          <div className="grid grid-cols-4 gap-2" role="group" aria-label="How well did you know it?">
            {GRADES.map((g, i) => (
              <button
                key={g}
                type="button"
                onClick={() => grade(g)}
                className={`${g === "good" ? btnPrimary : btnGhost} h-14 flex-col gap-0 px-2 text-sm`}
                aria-keyshortcuts={String(i + 1)}
              >
                {GRADE_LABEL[g]}
                <span className="text-[11.5px] font-semibold opacity-75">{now ? intervalLabel(card.schedule, g, now) : " "}</span>
              </button>
            ))}
          </div>
        ) : (
          <button type="button" onClick={() => setRevealed(true)} className={`${btnPrimary} h-14 w-full`} aria-keyshortcuts="Space">
            Show answer
          </button>
        )}
        <p className="mt-3 hidden text-center text-[12px] text-subtle sm:block">
          {revealed ? "Keys 1–4 grade the card" : "Space shows the answer"}
        </p>
      </div>
    </div>
  );
}
