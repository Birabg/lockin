import { strFromU8, unzipSync } from "fflate";
import { countWords, type RawChapter } from "./book-json";

/*
 * An EPUB is a zip of XHTML files. META-INF/container.xml points at the package file, whose spine lists the
 * chapters in reading order and whose table of contents names them.
 */

/** Spine documents shorter than this (cover, copyright page) are skipped. */
const MIN_SECTION_WORDS = 40;
const MAX_UNZIPPED_BYTES = 200 * 1024 * 1024;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(text: string) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/** XHTML to plain text, keeping paragraph breaks. */
export function htmlToText(html: string) {
  const body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html;
  return decodeEntities(
    body
      .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|section|article|pre)>/gi, "\n\n")
      .replace(/<[^>]+>/g, ""),
  );
}

const attr = (tag: string, name: string) =>
  tag
    .match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i"))
    ?.slice(2)
    .find((v) => v !== undefined);

/** Resolves `href` relative to the folder of `base`, both zip paths. */
export function resolvePath(base: string, href: string) {
  const parts = base.split("/").slice(0, -1);
  for (const seg of decodeURIComponent(href.split("#")[0]).split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

/** Chapter names from the EPUB 3 nav document or the EPUB 2 NCX, keyed by file path. */
function tocTitles(files: Record<string, Uint8Array>, tocPath: string | undefined) {
  const titles = new Map<string, string>();
  if (!tocPath || !files[tocPath]) return titles;
  const toc = strFromU8(files[tocPath]);
  const add = (href: string | undefined, label: string) => {
    const name = decodeEntities(label.replace(/<[^>]+>/g, ""))
      .replace(/\s+/g, " ")
      .trim();
    const path = href && resolvePath(tocPath, href);
    if (path && name && !titles.has(path)) titles.set(path, name);
  };
  for (const m of toc.matchAll(/<navPoint[\s\S]*?<text>([\s\S]*?)<\/text>[\s\S]*?<content[^>]*src=["']([^"']+)["']/gi)) add(m[2], m[1]);
  for (const m of toc.matchAll(/<a\s[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) add(m[1], m[2]);
  return titles;
}

export function extractEpub(bytes: Uint8Array): { title: string | null; chapters: RawChapter[] } {
  let total = 0;
  const files = unzipSync(bytes, {
    // a zip bomb would blow up memory, so stop counting once it's clearly not a book
    filter: (file) => {
      total += file.originalSize;
      if (total > MAX_UNZIPPED_BYTES) throw new Error("That EPUB is too big once unpacked");
      return true;
    },
  });
  const container = files["META-INF/container.xml"];
  if (!container) throw new Error("That file isn't a valid EPUB");
  const opfPath = strFromU8(container).match(/full-path=["']([^"']+)["']/i)?.[1];
  if (!opfPath || !files[opfPath]) throw new Error("That file isn't a valid EPUB");
  const opf = strFromU8(files[opfPath]);

  const manifest = new Map<string, { href: string; type: string; props: string }>();
  for (const [tag] of opf.matchAll(/<item\s[^>]*>/gi)) {
    const id = attr(tag, "id");
    const href = attr(tag, "href");
    if (id && href)
      manifest.set(id, { href: resolvePath(opfPath, href), type: attr(tag, "media-type") ?? "", props: attr(tag, "properties") ?? "" });
  }
  const nav = [...manifest.values()].find((m) => m.props.split(/\s+/).includes("nav"));
  const ncxId = opf.match(/<spine[^>]*\stoc=["']([^"']+)["']/i)?.[1];
  const ncx = ncxId ? manifest.get(ncxId) : [...manifest.values()].find((m) => m.type === "application/x-dtbncx+xml");
  const titles = tocTitles(files, nav?.href);
  for (const [path, name] of tocTitles(files, ncx?.href)) if (!titles.has(path)) titles.set(path, name);

  const rawTitle = opf.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i)?.[1];
  const title = rawTitle ? decodeEntities(rawTitle.replace(/<[^>]+>/g, "")).trim() || null : null;

  const chapters: RawChapter[] = [];
  for (const [tag] of opf.matchAll(/<itemref\s[^>]*>/gi)) {
    const item = manifest.get(attr(tag, "idref") ?? "");
    if (!item || !files[item.href] || item === nav) continue;
    const html = strFromU8(files[item.href]);
    const text = htmlToText(html);
    if (countWords(text) < MIN_SECTION_WORDS) continue;
    const heading = html.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i)?.[1];
    const name =
      titles.get(item.href) ??
      (heading &&
        decodeEntities(heading.replace(/<[^>]+>/g, ""))
          .replace(/\s+/g, " ")
          .trim()) ??
      `Section ${chapters.length + 1}`;
    chapters.push({
      title: name || `Section ${chapters.length + 1}`,
      blocks: text
        .split(/\n{2,}/)
        .map((t) => ({ text: t.trim() }))
        .filter((b) => b.text),
    });
  }
  return { title, chapters };
}
