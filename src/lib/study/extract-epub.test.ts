import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { decodeEntities, extractEpub, htmlToText, resolvePath } from "./extract-epub";

const para = (n: number, word: string) => `<p>${Array.from({ length: n }, () => word).join(" ")}</p>`;
const page = (body: string) =>
  `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body>${body}</body></html>`;

function epub(files: Record<string, string>) {
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
}

const CONTAINER = `<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;

describe("extractEpub", () => {
  it("reads chapters in spine order, named from the table of contents", () => {
    const book = epub({
      "META-INF/container.xml": CONTAINER,
      "OEBPS/content.opf": `<package><metadata><dc:title>Cell Biology &amp; You</dc:title></metadata>
        <manifest>
          <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
          <item id="cover" href="text/cover.xhtml" media-type="application/xhtml+xml"/>
          <item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
          <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine><itemref idref="cover"/><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
      "OEBPS/nav.xhtml": page(
        `<nav><ol><li><a href="text/ch1.xhtml">The Cell</a></li><li><a href="text/ch2.xhtml#top">Mitosis</a></li></ol></nav>`,
      ),
      "OEBPS/text/cover.xhtml": page(`<img src="cover.jpg"/><p>Cover</p>`),
      "OEBPS/text/ch1.xhtml": page(`<h1>Chapter One</h1>${para(30, "cell")}${para(30, "membrane")}`),
      "OEBPS/text/ch2.xhtml": page(`<h1>Two</h1>${para(50, "spindle")}`),
    });
    const { title, chapters } = extractEpub(book);
    expect(title).toBe("Cell Biology & You");
    expect(chapters.map((c) => c.title)).toEqual(["The Cell", "Mitosis"]);
    expect(chapters[0].blocks.map((b) => b.text.split(" ")[0])).toEqual(["Chapter", "cell", "membrane"]);
  });

  it("falls back to the NCX, then to the first heading", () => {
    const book = epub({
      "META-INF/container.xml": CONTAINER,
      "OEBPS/content.opf": `<package><manifest>
          <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
          <item id="a" href="a.html" media-type="application/xhtml+xml"/>
          <item id="b" href="b.html" media-type="application/xhtml+xml"/>
        </manifest><spine toc="ncx"><itemref idref="a"/><itemref idref="b"/></spine></package>`,
      "OEBPS/toc.ncx": `<ncx><navMap><navPoint><navLabel><text>Opening</text></navLabel><content src="a.html"/></navPoint></navMap></ncx>`,
      "OEBPS/a.html": page(para(60, "alpha")),
      "OEBPS/b.html": page(`<h2>Closing &#8212; Notes</h2>${para(60, "beta")}`),
    });
    expect(extractEpub(book).chapters.map((c) => c.title)).toEqual(["Opening", "Closing — Notes"]);
  });

  it("rejects a file that isn't an EPUB", () => {
    expect(() => extractEpub(epub({ "hello.txt": "hi" }))).toThrow("isn't a valid EPUB");
  });
});

describe("helpers", () => {
  it("decodes entities and strips markup", () => {
    expect(decodeEntities("a &amp; b &#x41; &#66; &bogus;")).toBe("a & b A B &bogus;");
    expect(htmlToText("<body><h1>T</h1><p>One<br/>two</p><style>x{}</style></body>").trim()).toBe("T\n\nOne\ntwo");
  });

  it("resolves paths inside the zip", () => {
    expect(resolvePath("OEBPS/content.opf", "text/ch1.xhtml")).toBe("OEBPS/text/ch1.xhtml");
    expect(resolvePath("OEBPS/text/nav.xhtml", "../images/a%20b.png#x")).toBe("OEBPS/images/a b.png");
  });
});
