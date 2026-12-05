import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { pageLabel } from "@/lib/study/book-json";
import { hostedAiReady } from "@/lib/study/flashcards";
import { freeRunsLeft, getBook } from "@/lib/study/library";
import { Icon } from "@/components/icon";
import { PageHeader, btnGhost, btnPrimary } from "@/components/ui";
import { DeleteBook } from "../library-client";
import { MakeCards } from "./make-cards";

export const metadata = { title: "Book" };

/** Reading time at about 230 words a minute, rounded to 5 minutes, for a sense of each section's size. */
const readingTime = (words: number) => {
  const min = Math.max(5, Math.round(words / 230 / 5) * 5);
  return min < 60 ? `~${min} min` : `~${Math.round((min / 60) * 10) / 10} h`;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export default async function BookPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser(`/dashboard/library/${id}`);
  const [book, freeLeft] = await Promise.all([getBook(user.id, id.slice(0, 64)), freeRunsLeft(user.id)]);
  if (!book) notFound();
  const due = book.chapters.reduce((sum, c) => sum + c.due, 0);

  return (
    <div className="mx-auto max-w-[880px]">
      <Link href="/dashboard/library" className="mb-3 inline-flex items-center gap-1 text-sm font-bold text-muted hover:text-foreground">
        ← Library
      </Link>
      <PageHeader
        title={book.title}
        showTitle
        subtitle={[book.kind.toUpperCase(), book.pages && `${book.pages} pages`, `${book.chapters.length} sections`]
          .filter(Boolean)
          .join(" · ")}
      />

      <div className="mb-6 flex flex-wrap gap-2">
        {due > 0 && (
          <Link href={`/dashboard/review?book=${book.id}`} className={`${btnPrimary} h-10 text-sm`}>
            <Icon name="cards" size={17} /> Review {due} due
          </Link>
        )}
        {book.status === "READY" && (
          <a href={`/api/books/${book.id}/json`} download className={`${btnGhost} h-10 text-sm`}>
            <Icon name="download" size={17} /> Export JSON
          </a>
        )}
        <DeleteBook id={book.id} title={book.title} />
      </div>

      {book.status === "FAILED" && <p className="panel mb-6 p-4 text-sm">{book.error ?? "Couldn’t read this file."}</p>}

      <ol className="space-y-2.5" aria-label="Sections">
        {book.chapters.map((c, i) => (
          <li key={c.id} id={`ch-${c.id}`} className="panel scroll-mt-24 p-4">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 w-6 shrink-0 text-right text-sm font-bold text-subtle tabular-nums">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="font-bold">{c.title}</p>
                <p className="mt-0.5 text-[13px] text-muted">
                  {[
                    pageLabel(c.pageStart, c.pageEnd),
                    readingTime(c.words),
                    c.cards > 0 && plural(c.cards, "card"),
                    c.sessions > 0 && plural(c.sessions, "session"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link href={`/dashboard/timer?chapter=${c.id}`} className={`${btnPrimary} h-9 px-4 text-[13px]`}>
                    Lock in
                  </Link>
                  <MakeCards chapterId={c.id} hasCards={c.cards > 0} hosted={hostedAiReady()} freeLeft={freeLeft} />
                  {c.due > 0 && (
                    <Link href={`/dashboard/review?chapter=${c.id}`} className={`${btnGhost} h-9 px-4 text-[13px]`}>
                      Review {c.due}
                    </Link>
                  )}
                </div>
              </div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
