"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { allow, limits } from "@/lib/rate-limit";
import { isSafeKey, storage } from "@/lib/storage";
import { toStudyUnits, type RawChapter } from "@/lib/study/book-json";
import { extractEpub } from "@/lib/study/extract-epub";
import { MIN_BOOK_WORDS, extractPdf } from "@/lib/study/extract-pdf";
import { CardError, apiKeySchema, generateCards, hostedAiReady } from "@/lib/study/flashcards";
import { freeRunsLeft } from "@/lib/study/library";
import { isGrade, schedule, type Grade } from "@/lib/study/review";

const MAX_BOOKS = 50;
const idSchema = z.string().min(1).max(64);

async function me() {
  const user = await getCurrentUser();
  if (!user) throw new Error("Sign in first");
  return user;
}

/** Errors from reading a file that are worth showing, as opposed to bugs. */
class ReadError extends Error {}

async function readBook(kind: "pdf" | "epub", bytes: Uint8Array) {
  if (kind === "epub") {
    try {
      return { ...extractEpub(bytes), pages: null };
    } catch (e) {
      throw new ReadError(e instanceof Error && /EPUB/.test(e.message) ? e.message : "Couldn't read that EPUB");
    }
  }
  try {
    return await extractPdf(bytes);
  } catch (e) {
    const name = e instanceof Error ? e.name : "";
    throw new ReadError(name === "PasswordException" ? "That PDF is password-protected" : "Couldn't read that PDF");
  }
}

const bookTitle = (fileName: string, found: string | null) =>
  (
    found ||
    fileName
      .replace(/\.(pdf|epub)$/i, "")
      .replace(/[_-]+/g, " ")
      .trim() ||
    "Untitled"
  ).slice(0, 120);

/**
 * Adds an uploaded file to the library: reads it into chapters once, now. The same file uploaded again opens the
 * copy already there instead.
 */
export async function addBook(key: string, fileName: string): Promise<{ id: string } | { error: string }> {
  const user = await me();
  const fileKey = z.string().max(200).refine(isSafeKey).parse(key);
  const name = z.string().max(300).parse(fileName);
  if (!fileKey.startsWith(`books/${user.id}/`)) throw new Error("Not your file");
  const kind = fileKey.endsWith(".epub") ? "epub" : "pdf";
  const store = storage();

  const bytes = await store.read(fileKey);
  if (!bytes) return { error: "The upload didn't arrive. Try again." };
  const hash = createHash("sha256").update(bytes).digest("hex");
  const existing = await db.book.findUnique({ where: { userId_hash: { userId: user.id, hash } }, select: { id: true } });
  if (existing) {
    await store.remove(store.publicUrl(fileKey)).catch(() => {});
    return { id: existing.id };
  }
  if (!(await allow(`books:${user.id}`, limits.books))) return { error: "Too many books at once. Try again later." };
  if ((await db.book.count({ where: { userId: user.id } })) >= MAX_BOOKS) {
    return { error: `Your library holds ${MAX_BOOKS} books. Remove one to add another.` };
  }

  const book = await db.book.create({
    data: { userId: user.id, title: bookTitle(name, null), kind, fileKey, hash, bytes: bytes.length },
    select: { id: true },
  });
  try {
    const found = await readBook(kind, bytes);
    const units = toStudyUnits(found.chapters as RawChapter[]);
    const words = units.reduce((sum, u) => sum + u.words, 0);
    if (words < MIN_BOOK_WORDS) {
      throw new ReadError(
        kind === "pdf"
          ? "This PDF has no text to read. It's probably scanned pages, which aren't supported yet."
          : "This book has no text to read",
      );
    }
    await db.$transaction([
      db.chapter.createMany({ data: units.map((u, position) => ({ ...u, position, bookId: book.id })) }),
      db.book.update({ where: { id: book.id }, data: { status: "READY", pages: found.pages, title: bookTitle(name, found.title) } }),
    ]);
  } catch (e) {
    const message = e instanceof ReadError ? e.message : "Couldn't read that file";
    if (!(e instanceof ReadError)) console.error("Book extraction failed", book.id, e);
    await db.book.update({ where: { id: book.id }, data: { status: "FAILED", error: message } });
  }
  revalidatePath("/dashboard/library");
  return { id: book.id };
}

export async function deleteBook(bookId: string) {
  const user = await me();
  const book = await db.book.findFirst({ where: { id: idSchema.parse(bookId), userId: user.id }, select: { id: true, fileKey: true } });
  if (!book) return;
  await db.book.delete({ where: { id: book.id } });
  const store = storage();
  await store.remove(store.publicUrl(book.fileKey)).catch(() => {});
  revalidatePath("/dashboard/library");
}

/**
 * Makes flashcards for a chapter with AI. Without `apiKey` it uses Lockin's key and the monthly allowance; with
 * one, the person's own key, which is used for this request only and never stored or logged.
 */
export async function makeCards(chapterId: string, apiKey: string | null): Promise<{ count: number } | { error: string }> {
  const user = await me();
  const id = idSchema.parse(chapterId);
  const key = apiKey === null || apiKey === "" ? null : apiKeySchema.safeParse(apiKey);
  if (key && !key.success) return { error: key.error.issues[0]?.message ?? "That API key isn't valid" };
  const ownKey = key ? key.data : null;

  const chapter = await db.chapter.findFirst({
    where: { id, book: { userId: user.id } },
    select: { id: true, title: true, text: true, words: true },
  });
  if (!chapter) return { error: "That chapter isn't in your library" };
  if (!ownKey) {
    if (!hostedAiReady()) return { error: "Free flashcards aren't set up here yet. Add your own Anthropic key to make them." };
    if ((await freeRunsLeft(user.id)) <= 0) {
      return { error: "You've used this month's free flashcards. Add your own Anthropic key to keep going." };
    }
  }
  if (!(await allow(`cards:${user.id}`, limits.cards))) return { error: "That's a lot of flashcards for one hour. Try again later." };

  try {
    const cards = await generateCards(chapter, ownKey);
    await db.$transaction([
      db.flashcard.createMany({ data: cards.map((c) => ({ ...c, userId: user.id, chapterId: chapter.id })) }),
      db.cardGeneration.create({ data: { userId: user.id, chapterId: chapter.id, ownKey: !!ownKey, cards: cards.length } }),
    ]);
    revalidatePath("/dashboard/library", "layout");
    return { count: cards.length };
  } catch (e) {
    if (e instanceof CardError) return { error: e.message };
    console.error("Flashcard generation failed", chapter.id, e instanceof Error ? e.message : e);
    return { error: "Couldn't make flashcards just now. Try again." };
  }
}

/** Records how a review went and schedules the card's next one. Returns when it's next due. */
export async function reviewCard(cardId: string, grade: Grade): Promise<{ due: string } | null> {
  const user = await me();
  if (!isGrade(grade)) throw new Error("Unknown grade");
  const card = await db.flashcard.findFirst({
    where: { id: idSchema.parse(cardId), userId: user.id },
    select: { id: true, intervalDays: true, ease: true, reps: true, lapses: true },
  });
  if (!card) return null;
  const now = new Date();
  const next = schedule(card, grade, now);
  await db.flashcard.update({ where: { id: card.id }, data: { ...next, lastReviewedAt: now } });
  return { due: next.due.toISOString() };
}

export async function deleteCard(cardId: string) {
  const user = await me();
  await db.flashcard.deleteMany({ where: { id: idSchema.parse(cardId), userId: user.id } });
}
