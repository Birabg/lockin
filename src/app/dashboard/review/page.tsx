import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getDueCards } from "@/lib/study/library";
import { EmptyState, PageHeader, btnPrimary } from "@/components/ui";
import { ReviewDeck } from "./review-deck";

export const metadata = { title: "Review" };

export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ chapter?: string; book?: string }> }) {
  const { chapter, book } = await searchParams;
  const scope = { chapterId: chapter?.slice(0, 64), bookId: book?.slice(0, 64) };
  const query = chapter ? `?chapter=${encodeURIComponent(chapter)}` : book ? `?book=${encodeURIComponent(book)}` : "";
  const user = await requireUser(`/dashboard/review${query}`);
  const cards = await getDueCards(user.id, scope);

  return (
    <div className="mx-auto max-w-[640px]">
      <PageHeader title="Review" />
      {cards.length === 0 ? (
        <EmptyState
          title="Nothing due"
          body="Cards come back when you’re about to forget them. Make some from a chapter in your library, or check back later."
          action={
            <Link href="/dashboard/library" className={`${btnPrimary} h-11`}>
              Open library
            </Link>
          }
        />
      ) : (
        <ReviewDeck
          cards={cards.map((c) => ({
            id: c.id,
            front: c.front,
            back: c.back,
            source: `${c.chapter.book.title} · ${c.chapter.title}`,
            schedule: { intervalDays: c.intervalDays, ease: c.ease, reps: c.reps, lapses: c.lapses },
          }))}
        />
      )}
    </div>
  );
}
