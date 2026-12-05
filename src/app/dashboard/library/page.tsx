import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { uploadsEnabled } from "@/lib/storage";
import { FREE_CHAPTERS_PER_MONTH, hostedAiReady } from "@/lib/study/flashcards";
import { countDue, freeRunsLeft, getBooks } from "@/lib/study/library";
import { EmptyState, PageHeader, SectionTitle, btnPrimary } from "@/components/ui";
import { Icon } from "@/components/icon";
import { AiKeyPanel, UploadBook } from "./library-client";

export const metadata = { title: "Library" };

export default async function LibraryPage() {
  const user = await requireUser("/dashboard/library");
  const [books, due, freeLeft] = await Promise.all([getBooks(user.id), countDue(user.id), freeRunsLeft(user.id)]);
  const canUpload = uploadsEnabled();

  return (
    <div className="mx-auto max-w-[880px]">
      <PageHeader
        title="Library"
        subtitle="Add a PDF or EPUB. Lockin splits it into chapters you can lock in on, then turns each one into flashcards."
      />

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <UploadBook disabled={!canUpload} />
        {due > 0 && (
          <Link href="/dashboard/review" className={`${btnPrimary} h-11`}>
            <Icon name="cards" size={18} /> Review {due} {due === 1 ? "card" : "cards"}
          </Link>
        )}
      </div>
      {!canUpload && <p className="mb-6 text-sm text-muted">Uploads are turned off here because file storage isn’t set up yet.</p>}

      {books.length === 0 ? (
        <EmptyState
          title="Your library is empty"
          body="Add a textbook or course reader. Text-based PDFs and EPUBs work; scanned pages don’t yet."
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2" aria-label="Books">
          {books.map((b) => (
            <li key={b.id}>
              <Link href={`/dashboard/library/${b.id}`} className="panel flex h-full gap-3.5 p-4 transition-colors hover:border-primary/40">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-inset text-muted">
                  <Icon name="library" size={22} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 font-bold">{b.title}</span>
                  <span className="mt-1 block text-[13px] text-muted">
                    {b.status === "READY"
                      ? [
                          b.kind.toUpperCase(),
                          `${b.chapterCount} ${b.chapterCount === 1 ? "section" : "sections"}`,
                          b.cardCount > 0 && `${b.cardCount} cards`,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : b.status === "FAILED"
                        ? (b.error ?? "Couldn’t read this file")
                        : "Reading…"}
                  </span>
                  {b.dueCount > 0 && (
                    <span className="mt-2 inline-block text-[12.5px] font-bold text-primary">{b.dueCount} due for review</span>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <SectionTitle>Flashcards with AI</SectionTitle>
      <AiKeyPanel hosted={hostedAiReady()} freeLeft={freeLeft} freeTotal={FREE_CHAPTERS_PER_MONTH} />
    </div>
  );
}
