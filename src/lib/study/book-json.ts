/*
 * The book format everything in the library speaks: extraction produces it, flashcards read it, and it can be
 * exported as JSON. A book is a list of study units: chapters, with long ones split into parts small enough
 * to study in a session and to hand to the AI in one piece.
 */

export const BOOK_JSON_VERSION = 1;

/** Longer chapters are split into parts of about this many words. */
export const MAX_UNIT_WORDS = 6000;

export type BookJson = {
  version: typeof BOOK_JSON_VERSION;
  /** SHA-256 of the file. */
  id: string;
  source: { type: "pdf" | "epub"; title: string; pages: number | null };
  chapters: {
    id: string;
    title: string;
    /** First and last page, for PDFs. */
    pages: [number, number] | null;
    words: number;
    text: string;
  }[];
};

/** A run of text as the extractor found it, with its page when the format has pages. */
export type Block = { text: string; page?: number };

/** A chapter as found in the file, before long ones are split. */
export type RawChapter = { title: string; blocks: Block[] };

/** A study unit, as stored. */
export type StudyUnit = { title: string; text: string; pageStart: number | null; pageEnd: number | null; words: number };

export const countWords = (text: string) => (text.match(/\S+/g) ?? []).length;

/** Tidies extracted text: one space between words, at most one blank line between paragraphs. */
export function cleanText(text: string) {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Turns the chapters found in a file into study units. Empty chapters are dropped, and a chapter over
 * `maxWords` is split at block boundaries into "Title (part 1 of 3)" and so on, so no text is ever cut off.
 */
export function toStudyUnits(chapters: RawChapter[], maxWords = MAX_UNIT_WORDS): StudyUnit[] {
  const units: StudyUnit[] = [];
  for (const chapter of chapters) {
    const blocks = chapter.blocks.map((b) => ({ ...b, text: cleanText(b.text) })).filter((b) => b.text);
    const groups: (typeof blocks)[] = [];
    let current: typeof blocks = [];
    let words = 0;
    for (const block of blocks) {
      const n = countWords(block.text);
      if (current.length && words + n > maxWords) {
        groups.push(current);
        current = [];
        words = 0;
      }
      current.push(block);
      words += n;
    }
    if (current.length) groups.push(current);

    groups.forEach((group, i) => {
      const text = group.map((b) => b.text).join("\n\n");
      const pages = group.flatMap((b) => (b.page === undefined ? [] : [b.page]));
      units.push({
        title: groups.length > 1 ? `${chapter.title} (part ${i + 1} of ${groups.length})` : chapter.title,
        text,
        pageStart: pages.length ? Math.min(...pages) : null,
        pageEnd: pages.length ? Math.max(...pages) : null,
        words: countWords(text),
      });
    });
  }
  return units;
}

/** The stored book as the exportable JSON format. */
export function toBookJson(
  book: { hash: string; kind: string; title: string; pages: number | null },
  chapters: { id: string; title: string; text: string; pageStart: number | null; pageEnd: number | null; words: number }[],
): BookJson {
  return {
    version: BOOK_JSON_VERSION,
    id: book.hash,
    source: { type: book.kind === "epub" ? "epub" : "pdf", title: book.title, pages: book.pages },
    chapters: chapters.map((c) => ({
      id: c.id,
      title: c.title,
      pages: c.pageStart !== null && c.pageEnd !== null ? [c.pageStart, c.pageEnd] : null,
      words: c.words,
      text: c.text,
    })),
  };
}

/** "Chapter 4 · pp. 88–121", or just the title for a book without pages. */
export function pageLabel(pageStart: number | null, pageEnd: number | null) {
  if (pageStart === null || pageEnd === null) return null;
  return pageStart === pageEnd ? `p. ${pageStart}` : `pp. ${pageStart}–${pageEnd}`;
}
