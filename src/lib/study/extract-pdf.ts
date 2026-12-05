import "server-only";
import { extractText, getDocumentProxy, getMeta } from "unpdf";
import { cleanText, countWords, type RawChapter } from "./book-json";

/** Pages grouped this many at a time when a PDF has no outline to split it by. */
const PAGES_PER_SECTION = 10;
/** Below this many words in the whole file, it's almost certainly scanned images, not text. */
export const MIN_BOOK_WORDS = 50;

type OutlineNode = { title: string; dest: string | unknown[] | null; items: OutlineNode[] };
type PdfDoc = Awaited<ReturnType<typeof getDocumentProxy>>;

/** The page index (0-based) an outline entry points at, or null when it can't be resolved. */
async function pageOf(pdf: PdfDoc, dest: OutlineNode["dest"]): Promise<number | null> {
  try {
    const explicit = typeof dest === "string" ? await pdf.getDestination(dest) : dest;
    const ref = Array.isArray(explicit) ? explicit[0] : null;
    if (ref === null || ref === undefined) return null;
    // a destination holds a page reference, or sometimes the page index itself
    return typeof ref === "number" ? ref : await pdf.getPageIndex(ref as Parameters<PdfDoc["getPageIndex"]>[0]);
  } catch {
    return null;
  }
}

/**
 * Where chapters start, from the outline (the bookmarks panel): its top level, or the level below when the
 * top is a single entry wrapping the whole book. Sorted, one start per page.
 */
async function chapterStarts(pdf: PdfDoc): Promise<{ title: string; page: number }[]> {
  let outline = ((await pdf.getOutline().catch(() => null)) ?? []) as OutlineNode[];
  if (outline.length === 1 && outline[0].items.length > 1) outline = outline[0].items;
  const starts: { title: string; page: number }[] = [];
  for (const node of outline) {
    const page = await pageOf(pdf, node.dest);
    const title = node.title.replace(/\s+/g, " ").trim();
    if (page !== null && title && !starts.some((s) => s.page === page)) starts.push({ title, page });
  }
  return starts.sort((a, b) => a.page - b.page);
}

/** Reads a PDF into chapters, one block per page, so every chapter knows its pages. */
export async function extractPdf(bytes: Uint8Array): Promise<{ title: string | null; pages: number; chapters: RawChapter[] }> {
  // pdf.js takes ownership of the buffer it's given, so it gets a copy
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  try {
    const [{ text, totalPages }, meta, starts] = await Promise.all([
      extractText(pdf, { mergePages: false }),
      getMeta(pdf).catch(() => null),
      chapterStarts(pdf),
    ]);
    const blocks = text.map((t, i) => ({ text: cleanText(t), page: i + 1 }));
    const title = typeof meta?.info?.Title === "string" ? meta.info.Title.trim() || null : null;
    const chapters: RawChapter[] = [];

    if (starts.length >= 2) {
      // anything before the first chapter (title page, contents, preface) is studied as one section
      if (starts[0].page > 0) chapters.push({ title: "Front matter", blocks: blocks.slice(0, starts[0].page) });
      starts.forEach((start, i) => {
        const end = i + 1 < starts.length ? starts[i + 1].page : totalPages;
        chapters.push({ title: start.title, blocks: blocks.slice(start.page, end) });
      });
    } else {
      for (let from = 0; from < totalPages; from += PAGES_PER_SECTION) {
        const to = Math.min(totalPages, from + PAGES_PER_SECTION);
        chapters.push({ title: from + 1 === to ? `Page ${to}` : `Pages ${from + 1}–${to}`, blocks: blocks.slice(from, to) });
      }
    }
    // front matter with next to nothing in it isn't worth a study unit
    const kept = chapters.filter((c) => c.title !== "Front matter" || countWords(c.blocks.map((b) => b.text).join(" ")) >= 150);
    return { title, pages: totalPages, chapters: kept };
  } finally {
    // frees the parser's memory; the document has no destroy() of its own, its loading task does
    await pdf.loadingTask.destroy().catch(() => {});
  }
}
