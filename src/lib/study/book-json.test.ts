import { describe, expect, it } from "vitest";
import { cleanText, countWords, pageLabel, toBookJson, toStudyUnits } from "./book-json";

const words = (n: number, w = "word") => Array.from({ length: n }, () => w).join(" ");

describe("toStudyUnits", () => {
  it("keeps a short chapter whole, with its page range", () => {
    const [unit, ...rest] = toStudyUnits([
      {
        title: "Alkenes",
        blocks: [
          { text: "Alkenes have a double bond.", page: 88 },
          { text: "They add things.", page: 89 },
        ],
      },
    ]);
    expect(rest).toEqual([]);
    expect(unit).toEqual({
      title: "Alkenes",
      text: "Alkenes have a double bond.\n\nThey add things.",
      pageStart: 88,
      pageEnd: 89,
      words: 8,
    });
  });

  it("splits a long chapter into numbered parts without losing any text", () => {
    const blocks = [1, 2, 3, 4, 5].map((page) => ({ text: words(400, `p${page}`), page }));
    const units = toStudyUnits([{ title: "Kinetics", blocks }], 1000);
    expect(units.map((u) => u.title)).toEqual(["Kinetics (part 1 of 3)", "Kinetics (part 2 of 3)", "Kinetics (part 3 of 3)"]);
    expect(units.map((u) => [u.pageStart, u.pageEnd])).toEqual([
      [1, 2],
      [3, 4],
      [5, 5],
    ]);
    expect(units.reduce((sum, u) => sum + u.words, 0)).toBe(2000);
  });

  it("keeps a single block over the limit whole rather than cutting it", () => {
    const units = toStudyUnits([{ title: "Big", blocks: [{ text: words(50) }] }], 10);
    expect(units).toHaveLength(1);
    expect(units[0].words).toBe(50);
  });

  it("drops chapters with no text and leaves pages null for books without them", () => {
    const units = toStudyUnits([
      { title: "Cover", blocks: [{ text: "   \n " }] },
      { title: "One", blocks: [{ text: "Some text" }] },
    ]);
    expect(units).toEqual([{ title: "One", text: "Some text", pageStart: null, pageEnd: null, words: 2 }]);
  });
});

describe("cleanText and countWords", () => {
  it("tidies spacing and blank lines", () => {
    expect(cleanText("  a\t\tb \r\n\n\n\n c d  ")).toBe("a b\n\nc d");
    expect(countWords("one  two\nthree")).toBe(3);
  });
});

describe("toBookJson", () => {
  it("exports the stored book in the versioned format", () => {
    const json = toBookJson({ hash: "abc", kind: "pdf", title: "Chem", pages: 10 }, [
      { id: "c1", title: "One", text: "Hi", pageStart: 1, pageEnd: 3, words: 1 },
      { id: "c2", title: "Two", text: "Yo", pageStart: null, pageEnd: null, words: 1 },
    ]);
    expect(json).toEqual({
      version: 1,
      id: "abc",
      source: { type: "pdf", title: "Chem", pages: 10 },
      chapters: [
        { id: "c1", title: "One", pages: [1, 3], words: 1, text: "Hi" },
        { id: "c2", title: "Two", pages: null, words: 1, text: "Yo" },
      ],
    });
  });
});

describe("pageLabel", () => {
  it("reads naturally", () => {
    expect(pageLabel(4, 4)).toBe("p. 4");
    expect(pageLabel(88, 121)).toBe("pp. 88–121");
    expect(pageLabel(null, null)).toBeNull();
  });
});
