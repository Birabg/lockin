"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { makeCards } from "@/app/actions/study";
import { toast } from "@/components/toaster";
import { btnGhost } from "@/components/ui";
import { readAiKey } from "@/lib/study/ai-key";

export function MakeCards({
  chapterId,
  hasCards,
  hosted,
  freeLeft,
}: {
  chapterId: string;
  hasCards: boolean;
  hosted: boolean;
  freeLeft: number;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  function onClick() {
    const key = readAiKey();
    if (!key && (!hosted || freeLeft <= 0)) {
      toast(
        hosted
          ? "You’ve used this month’s free flashcards. Add your own key in the Library."
          : "Add your own Anthropic key in the Library first.",
        "error",
      );
      return;
    }
    start(async () => {
      try {
        const result = await makeCards(chapterId, key);
        if ("error" in result) return toast(result.error, "error");
        toast(`Made ${result.count} flashcards`);
        router.refresh();
      } catch {
        toast("Couldn’t make flashcards just now. Try again.", "error");
      }
    });
  }

  return (
    <button type="button" onClick={onClick} disabled={pending} className={`${btnGhost} h-9 px-4 text-[13px]`} aria-live="polite">
      {pending ? "Writing cards…" : hasCards ? "More flashcards" : "Make flashcards"}
    </button>
  );
}
