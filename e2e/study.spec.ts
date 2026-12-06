import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { buildPdf } from "../src/lib/study/test-pdf";

const db = new PrismaClient();
const run = randomBytes(3).toString("hex");

test.afterAll(() => db.$disconnect());

async function signUp(page: Page, username: string) {
  await page.goto("/signup");
  await page.fill("[name=name]", `Study ${run}`);
  await page.fill("[name=username]", username);
  await page.fill("[name=email]", `${username}@example.com`);
  await page.fill("[name=password]", "password123");
  await page.getByRole("button", { name: "Join free" }).click();
  await page.waitForURL("**/dashboard**");
}

const facts = (topic: string) => Array.from({ length: 8 }, (_, i) => `${topic} fact number ${i + 1} explains one idea clearly.`);

// a unique file per run, so the library's same-file check never sends this test to an older copy
const book = Buffer.from(
  buildPdf({
    title: `Cell Biology ${run}`,
    pages: [facts("Membranes"), facts("Membrane transport"), facts("Mitochondria"), facts("Mitochondrial energy")],
    outline: [
      { title: "1 Membranes", page: 1 },
      { title: "2 Mitochondria", page: 3 },
    ],
  }),
);

test("a book goes from upload to chapters, a focus session, flashcards and a review", async ({ page }) => {
  const username = `s${run}`;
  await signUp(page, username);

  // upload: the PDF is read into its outline's chapters
  await page.goto("/dashboard/library");
  await expect(page.getByText("Your library is empty")).toBeVisible();
  await page.locator("input[type=file]").setInputFiles({ name: "cells.pdf", mimeType: "application/pdf", buffer: book });
  await page.waitForURL("**/dashboard/library/**");
  await expect(page.getByRole("heading", { name: `Cell Biology ${run}` })).toBeVisible();
  const sections = page.getByRole("list", { name: "Sections" }).getByRole("listitem");
  await expect(sections).toHaveCount(2);
  await expect(sections.first()).toContainText("1 Membranes");
  await expect(sections.first()).toContainText("pp. 1–2");

  // lock in on a chapter: the timer opens with the chapter as the session's label
  await sections.first().getByRole("link", { name: "Lock in" }).click();
  await page.waitForURL("**/dashboard/timer?chapter=*");
  await expect(page.getByText("1 Membranes").first()).toBeVisible();
  await page.getByRole("button", { name: "Hold to lock in" }).hover();
  await page.mouse.down();
  await page.locator("[data-immersive-view]").waitFor();
  await page.mouse.up();
  const user = await db.user.findUniqueOrThrow({ where: { username } });
  const session = await db.focusSession.findFirstOrThrow({ where: { userId: user.id, status: "ACTIVE" }, include: { chapter: true } });
  expect(session.chapter?.title).toBe("1 Membranes");
  expect(session.label).toBe("1 Membranes");
  await db.focusSession.update({ where: { id: session.id }, data: { status: "ABANDONED", activeKey: null } }).catch(() => {});

  // flashcards, in AI test mode: sample cards from the chapter's own sentences
  await page.goto(`/dashboard/library/${session.chapter!.bookId}`);
  await sections.first().getByRole("button", { name: "Make flashcards" }).click();
  await expect(page.getByText(/Made \d+ flashcards/)).toBeVisible();
  await expect(sections.first().getByRole("link", { name: /Review \d+/ })).toBeVisible();
  const made = await db.flashcard.count({ where: { userId: user.id } });
  expect(made).toBeGreaterThanOrEqual(5);
  expect(await db.cardGeneration.count({ where: { userId: user.id, ownKey: false } })).toBe(1);

  // review: reveal, grade, and the card moves out to its next date
  await sections
    .first()
    .getByRole("link", { name: /Review \d+/ })
    .click();
  await page.waitForURL("**/dashboard/review?chapter=*");
  await expect(page.getByText(`${made} left`)).toBeVisible();
  await page.getByRole("button", { name: "Show answer" }).click();
  await expect(page.getByRole("group", { name: "How well did you know it?" })).toContainText("1d");
  await page.getByRole("button", { name: /^Good/ }).click();
  await expect(page.getByText(`${made - 1} left`)).toBeVisible();
  await expect
    .poll(() => db.flashcard.count({ where: { userId: user.id, reps: 1, due: { gt: new Date(Date.now() + 12 * 3600_000) } } }))
    .toBe(1);

  // the export has the chapters with their text
  const res = await page.request.get(`/api/books/${session.chapter!.bookId}/json`);
  expect(res.ok()).toBe(true);
  const json = await res.json();
  expect(json.version).toBe(1);
  expect(json.chapters.map((c: { title: string }) => c.title)).toEqual(["1 Membranes", "2 Mitochondria"]);
  expect(json.chapters[1].text).toContain("Mitochondria fact number 1");
});
