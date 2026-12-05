import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { toBookJson } from "@/lib/study/book-json";

/** A book as Lockin's JSON format: its chapters with their text, for use elsewhere. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response("Sign in first", { status: 401 });
  const { id } = await params;
  const book = await db.book.findFirst({
    where: { id: id.slice(0, 64), userId: user.id, status: "READY" },
    select: {
      hash: true,
      kind: true,
      title: true,
      pages: true,
      chapters: {
        orderBy: { position: "asc" },
        select: { id: true, title: true, text: true, pageStart: true, pageEnd: true, words: true },
      },
    },
  });
  if (!book) return new Response("Not found", { status: 404 });
  const name =
    book.title
      .replace(/[^\w .-]+/g, "")
      .trim()
      .slice(0, 80) || "book";
  return new Response(JSON.stringify(toBookJson(book, book.chapters), null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}.json"`,
      "Cache-Control": "private, no-store",
    },
  });
}
