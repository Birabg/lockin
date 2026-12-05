import "server-only";
import { db } from "@/lib/db";
import { FREE_CHAPTERS_PER_MONTH } from "./flashcards";

/** Due cards per chapter, for the chapters given. */
async function dueByChapter(userId: string, now: Date) {
  const rows = await db.flashcard.groupBy({ by: ["chapterId"], where: { userId, due: { lte: now } }, _count: { _all: true } });
  return new Map(rows.map((r) => [r.chapterId, r._count._all]));
}

/** The person's books, newest first, with how many chapters each has and how many cards are due. */
export async function getBooks(userId: string) {
  const now = new Date();
  const [books, due] = await Promise.all([
    db.book.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        title: true,
        kind: true,
        pages: true,
        status: true,
        error: true,
        createdAt: true,
        chapters: { select: { id: true, _count: { select: { cards: true } } } },
      },
    }),
    dueByChapter(userId, now),
  ]);
  return books.map(({ chapters, ...book }) => ({
    ...book,
    chapterCount: chapters.length,
    cardCount: chapters.reduce((sum, c) => sum + c._count.cards, 0),
    dueCount: chapters.reduce((sum, c) => sum + (due.get(c.id) ?? 0), 0),
  }));
}

/** One of the person's books with its chapters (without their text), or null. */
export async function getBook(userId: string, id: string) {
  const now = new Date();
  const [book, due] = await Promise.all([
    db.book.findFirst({
      where: { id, userId },
      select: {
        id: true,
        title: true,
        kind: true,
        pages: true,
        status: true,
        error: true,
        chapters: {
          orderBy: { position: "asc" },
          select: {
            id: true,
            title: true,
            pageStart: true,
            pageEnd: true,
            words: true,
            _count: { select: { cards: true, sessions: true } },
          },
        },
      },
    }),
    dueByChapter(userId, now),
  ]);
  if (!book) return null;
  return {
    ...book,
    chapters: book.chapters.map(({ _count, ...c }) => ({ ...c, cards: _count.cards, sessions: _count.sessions, due: due.get(c.id) ?? 0 })),
  };
}

/** A chapter of one of the person's books, with its book's title, or null. */
export const getChapter = (userId: string, id: string) =>
  db.chapter.findFirst({
    where: { id, book: { userId } },
    select: { id: true, title: true, bookId: true, book: { select: { title: true } } },
  });

export const countDue = (userId: string) => db.flashcard.count({ where: { userId, due: { lte: new Date() } } });

/** Cards due now, oldest due first, from one chapter, one book, or everything. */
export function getDueCards(userId: string, scope: { chapterId?: string; bookId?: string }, take = 50) {
  return db.flashcard.findMany({
    where: {
      userId,
      due: { lte: new Date() },
      ...(scope.chapterId ? { chapterId: scope.chapterId } : scope.bookId ? { chapter: { bookId: scope.bookId } } : {}),
    },
    orderBy: { due: "asc" },
    take,
    select: {
      id: true,
      front: true,
      back: true,
      intervalDays: true,
      ease: true,
      reps: true,
      lapses: true,
      chapter: { select: { title: true, book: { select: { title: true } } } },
    },
  });
}

const monthStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/** Chapters left this month on Lockin's key. Runs on the person's own key don't count. */
export async function freeRunsLeft(userId: string) {
  const used = await db.cardGeneration.count({ where: { userId, ownKey: false, createdAt: { gte: monthStart() } } });
  return Math.max(0, FREE_CHAPTERS_PER_MONTH - used);
}
