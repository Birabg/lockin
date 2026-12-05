import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { extractPdf } = await import("./extract-pdf");
const { buildPdf } = await import("./test-pdf");

const lines = (word: string, n = 8) => Array.from({ length: n }, (_, i) => `${word} line ${i + 1} with some words in it`);

describe("extractPdf", () => {
  it("splits chapters where the outline says they start, with their pages", async () => {
    const pdf = buildPdf({
      title: "Organic Chemistry",
      pages: [["Title page"], lines("Alkanes"), lines("Alkanes more"), lines("Alkenes"), lines("Alkenes more")],
      outline: [
        { title: "1 Alkanes", page: 2 },
        { title: "2 Alkenes", page: 4 },
      ],
    });
    const { title, pages, chapters } = await extractPdf(pdf);
    expect(title).toBe("Organic Chemistry");
    expect(pages).toBe(5);
    // the near-empty title page before chapter 1 is left out
    expect(chapters.map((c) => [c.title, c.blocks.map((b) => b.page)])).toEqual([
      ["1 Alkanes", [2, 3]],
      ["2 Alkenes", [4, 5]],
    ]);
    expect(chapters[1].blocks[0].text).toContain("Alkenes line 1 with some words in it");
  });

  it("groups pages ten at a time when there's no outline", async () => {
    const pdf = buildPdf({ pages: Array.from({ length: 12 }, (_, i) => lines(`Page${i + 1}`, 2)) });
    const { title, chapters } = await extractPdf(pdf);
    expect(title).toBeNull();
    expect(chapters.map((c) => c.title)).toEqual(["Pages 1–10", "Pages 11–12"]);
  });
});
