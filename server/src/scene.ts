// The TV page as a native scene (SDK 0.35.0/0.36.0, manifest routes.scene "/tv.json"): what a
// Roku draws itself, with no browser. Built from the same public board as the web TV page
// (client/src/pages/TvPage.tsx): titles, progress, signed poster paths and the box's QR, never
// a link to the media server or a key.
//
// Laid out on 1920x1080. It must also look right on a level-1 Roku app (0.4.x): no columns or
// grids, square corners, plain fills. So texts sit in fixed slots, and the leader's frame is a
// coloured rect behind its card rather than a border.

import { sceneQr, sceneText, type SceneDocument, type SceneItem, type SceneSlide } from "@bargames/sdk";
import { runtime, watchLine, type SetItem, type TonightEntry, type TvBoard } from "@movies/shared";

// The web TV page's colours (gamekit's theme as the venue box shows it).
const C = {
  bg: "#0b2a2b",
  surface: "#143d3d",
  surface2: "#232a35",
  primary: "#ff4f9e",
  text: "#ffffff",
  muted: "#9fb3b3",
  blank: "#2a3340",
};

const X0 = 96;
const MAIN_W = 1304;
const SIDE_X = 1460;
const SIDE_W = 364;
const MAIN_TOP = 180;
const MAIN_BOTTOM = 936;
/** Where the TV draws announcements and captions, so they never cover the layout. */
export const SCENE_CAPTIONS = { x: X0, y: 956, w: 1728, h: 100 };

export interface SceneInput {
  board: TvBoard;
  venueName?: string;
  /** The guest page, for the QR and the short address under it. */
  guestUrl: string;
  /** When an open vote closes by itself (ms): a countdown the TV runs. */
  closesAt?: number;
  /** Poster paths as the TV fetches them (relative to the document: the app's base path). */
  poster: (path: string) => string;
}

const t = (s: string, max = 200) => sceneText(s, max);
const text = (s: string, x: number, y: number, size: number, o: Partial<Extract<SceneItem, { type: "text" }>> = {}): SceneItem => ({ type: "text", text: t(s), x, y, size, color: C.text, ...o });
const rect = (x: number, y: number, w: number, h: number, color: string, radius?: number): SceneItem => ({ type: "rect", x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), color, ...(radius ? { radius } : {}) });

/** A poster, or a blank tile with the first letter when there is none. */
function poster(o: SceneInput, path: string | undefined, title: string, x: number, y: number, w: number, h: number): SceneItem[] {
  const box = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
  if (path) return [{ type: "image", url: o.poster(path), ...box, fit: "cover", radius: 10 }];
  const size = Math.max(24, Math.round(Math.min(w, h) * 0.4));
  return [rect(x, y, w, h, C.blank, 10), text(title.slice(0, 1).toUpperCase(), box.x, Math.round(y + h / 2 - size * 0.6), size, { w: box.w, align: "center", bold: true, color: C.muted })];
}

/** Up to four posters side by side in one poster box: a set. */
function strip(o: SceneInput, items: SetItem[], x: number, y: number, w: number, h: number): SceneItem[] {
  const shown = items.slice(0, 4);
  const gap = 4;
  const each = (w - gap * (shown.length - 1)) / shown.length;
  return shown.flatMap((i, at) => poster(o, i.poster, i.title, x + at * (each + gap), y, each, h));
}

const votesWords = (n: number) => (n === 1 ? "1 vote" : `${n} votes`);
const setLine = (items: SetItem[]) => `${items.length} movies${items.some((i) => i.runtimeSec) ? ` · ${runtime(items.reduce((a, i) => a + (i.runtimeSec ?? 0), 0))}` : ""}`;
const titles = (items: SetItem[]) => items.map((i) => i.title).join(", ");

function header(o: SceneInput): SceneItem[] {
  const out: SceneItem[] = [];
  if (o.venueName) out.push(text(o.venueName, X0, 56, 30, { color: C.muted, w: 900, lines: 1 }));
  out.push(text(o.board.name, X0, 92, 52, { bold: true, w: 1100, lines: 1 }));
  if (o.board.here) out.push(text(o.board.here.name, SIDE_X, 96, 34, { w: SIDE_W, align: "right", color: C.muted, lines: 1 }));
  return out;
}

function side(o: SceneInput, voting: boolean): SceneItem[] {
  const out: SceneItem[] = [rect(SIDE_X, MAIN_TOP, SIDE_W, 420, C.surface, 24), sceneQr(o.guestUrl, { x: SIDE_X + 52, y: MAIN_TOP + 32, size: 260 })];
  out.push(text(voting ? "Scan to vote" : "See what's on", SIDE_X, MAIN_TOP + 310, 38, { bold: true, w: SIDE_W, align: "center", lines: 1 }));
  out.push(text(o.guestUrl.replace(/^https?:\/\//, "").replace(/\/$/, ""), SIDE_X + 16, MAIN_TOP + 362, 24, { w: SIDE_W - 32, align: "center", color: C.muted, lines: 1 }));
  if (voting || !o.board.playing.length) return out;
  let y = MAIN_TOP + 460;
  out.push(text("ON NOW", SIDE_X, y, 26, { bold: true, color: C.muted }));
  y += 44;
  for (const p of o.board.playing.slice(0, 3)) {
    out.push(text(p.tv, SIDE_X, y, 24, { color: C.muted, w: SIDE_W, lines: 1 }));
    out.push(text(p.title, SIDE_X, y + 30, 32, { bold: true, w: SIDE_W, lines: 1 }));
    if (p.progress != null) {
      const moving = !p.paused && p.endsInSec != null && p.endsInSec > 0;
      out.push({ type: "progress", x: SIDE_X, y: y + 78, w: SIDE_W, h: 10, color: C.primary, track: C.surface2, value: round(p.progress), ...(moving ? { to: 1, seconds: Math.round(p.endsInSec!) } : {}) });
    }
    y += 112;
  }
  return out;
}

const round = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;

// ---------------------------------------------------------------- the vote

function vote(o: SceneInput): SceneItem[] {
  const v = o.board.vote!;
  const out: SceneItem[] = [text("Vote for the next movie", X0, MAIN_TOP, 76, { bold: true, w: 960, lines: 1 })];
  if (o.closesAt != null) {
    out.push(text("CLOSES IN", X0 + MAIN_W - 300, MAIN_TOP + 4, 28, { bold: true, color: C.primary, w: 300, align: "right" }));
    out.push({ type: "countdown", endsAt: o.closesAt, x: X0 + MAIN_W - 300, y: MAIN_TOP + 36, size: 64, bold: true, color: C.primary, w: 300, align: "right", format: "m:ss", done: "Closing" });
  } else out.push(text(v.closes === "movie-end" ? "Closes when this movie ends" : "Open now", X0 + MAIN_W - 420, MAIN_TOP + 24, 36, { bold: true, color: C.primary, w: 420, align: "right", lines: 1 }));
  out.push(text(`${v.total === 1 ? "1 vote so far" : `${v.total} votes so far`}${!o.board.voteHere && v.tvName ? ` · the winner plays on ${v.tvName}` : ""}`, X0, MAIN_TOP + 104, 34, { color: C.muted, w: MAIN_W, lines: 1 }));

  const opts = v.options.slice(0, 8);
  const most = Math.max(1, ...opts.map((x) => x.votes));
  const lead = opts.reduce((a, x) => (x.votes > a ? x.votes : a), 0);
  const top = MAIN_TOP + 170;
  const h = MAIN_BOTTOM - top;
  const n = opts.length;
  if (!n) return out;
  const tall = n <= 4;
  const cols = tall ? n : 2;
  const rows = tall ? 1 : n <= 6 ? 3 : 4;
  const gap = tall ? 32 : n <= 6 ? 24 : 20;
  const cardW = Math.min(tall ? 400 : 9999, (MAIN_W - gap * (cols - 1)) / cols);
  const cardH = (h - gap * (rows - 1)) / rows;
  const x0 = X0 + (MAIN_W - (cardW * cols + gap * (cols - 1))) / 2;

  opts.forEach((op, i) => {
    const x = x0 + (i % cols) * (cardW + gap);
    const y = top + Math.floor(i / cols) * (cardH + gap);
    if (op.votes > 0 && op.votes === lead) out.push(rect(x - 5, y - 5, cardW + 10, cardH + 10, C.primary, 28));
    out.push(rect(x, y, cardW, cardH, C.surface, 24));
    const meta = op.items ? setLine(op.items) : [op.year, op.runtimeSec ? runtime(op.runtimeSec) : ""].filter(Boolean).join(" · ");
    const sub = op.items ? titles(op.items) : op.watch ? (watchLine(op.watch, 2) ?? "") : "";
    const bar = (bx: number, by: number, bw: number): SceneItem => ({ type: "progress", x: Math.round(bx), y: Math.round(by), w: Math.round(bw), h: 12, color: C.primary, track: C.surface2, value: round(op.votes / most) });
    if (tall) {
      const pad = 22;
      const textH = 230;
      const ph = cardH - pad * 2 - textH;
      const pw = Math.min(cardW - pad * 2, ph * (op.items ? 1.2 : 2 / 3));
      const px = x + (cardW - pw) / 2;
      out.push(...(op.items ? strip(o, op.items, px, y + pad, pw, ph) : poster(o, op.poster, op.title, px, y + pad, pw, ph)));
      const tx = x + pad;
      const tw = cardW - pad * 2;
      let ty = y + pad + ph + 16;
      out.push(text(op.title, tx, ty, 34, { bold: true, w: tw, lines: 2 }));
      ty += 86;
      if (meta) out.push(text(meta, tx, ty, 26, { color: C.muted, w: tw, lines: 1 }));
      if (sub) out.push(text(sub, tx, ty + 34, 26, { w: tw, lines: 1 }));
      out.push(bar(tx, ty + 80, tw));
      out.push(text(votesWords(op.votes), tx, ty + 102, 30, { bold: true }));
    } else {
      const pad = 12;
      const ph = cardH - pad * 2;
      const pw = op.items ? ph * 1.1 : ph * (2 / 3);
      out.push(...(op.items ? strip(o, op.items, x + pad, y + pad, pw, ph) : poster(o, op.poster, op.title, x + pad, y + pad, pw, ph)));
      const tx = x + pad + pw + 20;
      const tw = cardW - (tx - x) - 20;
      const roomy = rows === 3;
      let ty = y + pad + 2;
      out.push(text(op.title, tx, ty, 30, { bold: true, w: tw, lines: roomy ? 2 : 1 }));
      ty += roomy ? 78 : 40;
      const line = sub || meta;
      if (line) out.push(text(line, tx, ty, 24, { color: C.muted, w: tw, lines: 1 }));
      ty += 34;
      out.push(text(votesWords(op.votes), tx, ty, 26, { bold: true, w: 160, lines: 1 }));
      out.push(bar(tx + 170, ty + 10, tw - 170));
    }
  });
  return out;
}

// ---------------------------------------------------------------- up next and tonight

const NEXT_TITLES = 6;

function upNext(o: SceneInput): SceneItem[] {
  const next = o.board.upNext!;
  const out: SceneItem[] = [];
  const ph = 620;
  const pw = Math.round(ph * (2 / 3));
  out.push(...poster(o, next.poster, next.title, X0, MAIN_TOP + 20, pw, ph));
  const tx = X0 + pw + 56;
  const tw = MAIN_W - pw - 56;
  out.push(text("UP NEXT", tx, MAIN_TOP + 24, 34, { bold: true, color: C.primary }));
  out.push(text(next.title, tx, MAIN_TOP + 72, 68, { bold: true, w: tw, lines: 2 }));
  let y = MAIN_TOP + 250;
  if (next.items) {
    const many = next.items.length > NEXT_TITLES;
    next.items.slice(0, many ? NEXT_TITLES - 1 : NEXT_TITLES).forEach((ti, i) => {
      out.push(text(`${i + 1}. ${ti}`, tx, y, 36, { w: tw, lines: 1 }));
      y += 50;
    });
    if (many) (out.push(text(`and ${next.items.length - NEXT_TITLES + 1} more`, tx, y, 36, { color: C.muted })), (y += 50));
    y += 20;
  }
  out.push(text(`The vote picked it${next.votes ? ` with ${votesWords(next.votes)}` : ""}.${next.tvName ? ` It plays on ${next.tvName}.` : ""}`, tx, y, 34, { color: C.muted, w: tw, lines: 2 }));
  out.push(text("Starting soon", tx, MAIN_TOP + 560, 48, { bold: true, color: C.primary }));
  return out;
}

const TONIGHT_ROWS = 7;

function tonight(o: SceneInput, shown: TonightEntry[], more: number): SceneItem[] {
  const out: SceneItem[] = [text("TONIGHT", X0, MAIN_TOP + 10, 34, { bold: true, color: C.primary })];
  const room = shown.length <= 4;
  const rowH = room ? 118 : 94;
  let y = MAIN_TOP + 70;
  for (const e of shown) {
    out.push(rect(X0, y, MAIN_W, rowH - 14, e.onNow ? "#3a2440" : C.surface, 18));
    const right = e.onNow ? "On now" : (e.when ?? "");
    const tw = MAIN_W - 48 - (right ? 340 : 0);
    const watch = room && e.watch ? watchLine(e.watch, 2) : undefined;
    out.push(text(e.title, X0 + 24, y + (watch ? 12 : (rowH - 14) / 2 - 24), 40, { bold: true, w: tw, lines: 1 }));
    if (watch) out.push(text(watch, X0 + 24, y + 62, 26, { color: C.muted, w: tw, lines: 1 }));
    if (right) out.push(text(right, X0 + MAIN_W - 364, y + (rowH - 14) / 2 - 20, 34, { w: 340, align: "right", lines: 1, color: e.onNow ? C.primary : C.muted, bold: e.onNow }));
    y += rowH;
  }
  if (more) out.push(text(`and ${more} more on the guest page`, X0, y + 6, 30, { color: C.muted }));
  return out;
}

function idle(): SceneItem[] {
  return [
    text("MOVIE NIGHT", X0, MAIN_TOP + 120, 34, { bold: true, color: C.primary }),
    text("The next movie starts soon", X0, MAIN_TOP + 172, 80, { bold: true, w: MAIN_W, lines: 2 }),
    text("Scan the code to see what's on and to vote when a vote opens.", X0, MAIN_TOP + 380, 40, { color: C.muted, w: MAIN_W - 100, lines: 2 }),
  ];
}

// ---------------------------------------------------------------- the document

/**
 * One slide: the vote, the winner waiting, or tonight's list (more than seven entries page
 * through slides of seven). Pushed by sceneChanged when anything changes; the countdown and
 * playback bars run on the TV between fetches.
 */
export function buildScene(o: SceneInput): SceneDocument {
  const b = o.board;
  const voting = !!b.vote?.open;
  const base = [...header(o), ...side(o, voting)];
  const slides: SceneSlide[] = [];
  if (voting) slides.push({ id: "vote", items: [...base, ...vote(o)] });
  else if (b.upNext) slides.push({ id: "next", items: [...base, ...upNext(o)] });
  else if (!b.tonight.length) slides.push({ id: "idle", items: [...base, ...idle()] });
  else {
    const all = [...b.tonight.filter((e) => e.onNow), ...b.tonight.filter((e) => !e.onNow)];
    const pages = Math.min(4, Math.ceil(all.length / TONIGHT_ROWS));
    for (let p = 0; p < pages; p++) {
      const shown = all.slice(p * TONIGHT_ROWS, (p + 1) * TONIGHT_ROWS);
      const more = p === pages - 1 ? Math.max(0, all.length - pages * TONIGHT_ROWS) : 0;
      slides.push({ id: `tonight-${p + 1}`, seconds: 15, items: [...base, ...tonight(o, shown, more)] });
    }
  }
  return {
    v: 1,
    refresh: 30,
    transition: "fade",
    background: C.bg,
    captions: SCENE_CAPTIONS,
    slides,
  };
}
