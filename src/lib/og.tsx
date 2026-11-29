import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { brand, LOCK_MARK, LOCK_PATH } from "@/lib/brand";
import { siteUrl } from "@/lib/site";
import { isSafeKey, readLocalFile } from "@/lib/storage";

const LOCAL_MEDIA = "/media/";

/** The social preview cards (Open Graph / Twitter), in the app's own dark style. */

export const ogSize = { width: 1200, height: 630 };

export const og = {
  background: brand.background,
  foreground: "#ededef",
  muted: "#a1a1a8",
  subtle: "#8e8e96",
  primary: "#4f8ff7",
  streak: "#f5b366",
  card: "#1b1b1e",
  border: "#303035",
  live: "#4ade80",
  /** the warm light rising from the bottom, as on the focus page */
  glow: "radial-gradient(ellipse 90% 70% at 50% 125%, rgba(245, 150, 80, 0.30), rgba(245, 150, 80, 0.08) 55%, rgba(20, 20, 22, 0) 80%)",
  /** content stays this far from the edges, since some apps crop the card */
  pad: 64,
};

/** DM Sans, the app's font, from local files so the cards never fall back to a default face. */
export async function ogFonts() {
  // written out in full so the build traces the files and ships them with the server functions
  const [regular, bold, heavy] = await Promise.all([
    readFile(join(process.cwd(), "src/assets/fonts/dm-sans-400.woff")),
    readFile(join(process.cwd(), "src/assets/fonts/dm-sans-700.woff")),
    readFile(join(process.cwd(), "src/assets/fonts/dm-sans-800.woff")),
  ]);
  return [
    { name: "DM Sans", data: regular, weight: 400 as const, style: "normal" as const },
    { name: "DM Sans", data: bold, weight: 700 as const, style: "normal" as const },
    { name: "DM Sans", data: heavy, weight: 800 as const, style: "normal" as const },
  ];
}

/**
 * An avatar as a PNG data URL, since the card renderer can't read the WebP the app stores.
 * Null when it can't be fetched in time, so the card shows initials instead of failing.
 */
export async function ogAvatar(src: string | null, side: number) {
  if (!src) return null;
  try {
    let bytes: Uint8Array | null;
    if (src.startsWith(LOCAL_MEDIA)) {
      // local-disk uploads (dev): read the file rather than fetch the site from itself
      const key = src.slice(LOCAL_MEDIA.length);
      bytes = isSafeKey(key) ? await readLocalFile(key) : null;
    } else {
      const res = await fetch(new URL(src, siteUrl()), { signal: AbortSignal.timeout(3000) });
      bytes = res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
    }
    if (!bytes) return null;
    const png = await sharp(bytes, { limitInputPixels: 25_000_000 })
      .resize(side * 2, side * 2, { fit: "cover" })
      .png()
      .toBuffer();
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch {
    return null;
  }
}

/** The address shown at the bottom of a card. */
export const siteHost = () => new URL(siteUrl()).host;

/** The lock in a rounded square, then the wordmark, as in the top bar. */
export function OgLogo({ size = 64 }: { size?: number }) {
  return (
    <div style={{ display: "flex", alignItems: "center" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: size,
          height: size,
          borderRadius: size * 0.27,
          background: og.primary,
        }}
      >
        <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 24 24" fill="#ffffff">
          <path d={LOCK_PATH} />
        </svg>
      </div>
      <div style={{ marginLeft: size * 0.3, fontSize: size * 0.66, fontWeight: 800, letterSpacing: "-0.03em", color: og.foreground }}>
        {brand.name.toLowerCase()}
      </div>
    </div>
  );
}

/**
 * The "o" of the wordmark: the app's own padlock (the top bar's and the splash's), on its 28-unit grid.
 * `height` is the body's height in pixels; the shackle rises above it.
 */
function LogoLock({ height }: { height: number }) {
  const { shackle, body, keyholeTop, keyholeSlot } = LOCK_MARK;
  const k = height / body.height;
  // just the drawn part: the body's sides, and from the shackle's top edge (its stroke is 3) to the body's foot
  const top = 3;
  const w = body.width;
  const h = body.y + body.height - top;
  return (
    <svg width={w * k} height={h * k} viewBox={`${body.x} ${top} ${w} ${h}`}>
      <path d={shackle} fill="none" stroke={og.primary} strokeWidth={3} strokeLinecap="round" />
      <rect {...body} fill={og.primary} />
      <circle {...keyholeTop} fill={og.background} />
      <rect {...keyholeSlot} fill={og.background} />
    </svg>
  );
}

/** The site-wide card: the wordmark set large, with the lock-timer as its "o", and little else. */
export function DefaultCard() {
  const type = 290; // the wordmark's font size
  const xHeight = type * 0.43; // DM Sans 800
  const small = { fontSize: 22, fontWeight: 700, letterSpacing: "0.14em", textTransform: "uppercase" as const, color: og.subtle };
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: "100%",
        height: "100%",
        padding: "60px 72px",
        background: og.background,
        backgroundImage: "radial-gradient(ellipse 60% 60% at 100% 100%, rgba(245, 150, 80, 0.16), rgba(245, 150, 80, 0) 70%)",
        color: og.foreground,
        fontFamily: "DM Sans",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between" }}>
        <div style={small}>Focus with friends</div>
        <div style={{ ...small, letterSpacing: "0.04em", textTransform: "none", fontWeight: 400 }}>{siteHost()}</div>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "flex-end",
          marginLeft: -8,
          fontSize: type,
          fontWeight: 800,
          letterSpacing: "-0.065em",
          lineHeight: 0.8,
        }}
      >
        <span>l</span>
        <div style={{ display: "flex", margin: `0 ${type * 0.03}px ${type * 0.064}px ${type * 0.075}px` }}>
          <LogoLock height={xHeight} />
        </div>
        <span>ckin</span>
        <span style={{ color: og.primary }}>.</span>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
        <div style={{ fontSize: 30, fontWeight: 400, letterSpacing: "-0.01em", maxWidth: 600, lineHeight: 1.3, color: og.muted }}>
          Timers, streaks and a leaderboard, shared with the people who keep you going.
        </div>
        <div style={{ ...small, color: og.foreground }}>Start focusing →</div>
      </div>
    </div>
  );
}
