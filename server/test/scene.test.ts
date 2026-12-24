// The TV page as a native scene (routes.scene "/tv.json"): valid in every state, laid out on
// 1920x1080, and carrying no link to the media server and no key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkScene, sceneForWire, type SceneDocument, type SceneItem } from "@bargames/sdk";
import type { SetItem, TvBoard, VoteOption } from "@movies/shared";
import { buildScene, SCENE_CAPTIONS } from "../src/scene.js";
import { startApp } from "./fakes.js";

const watch = { region: "US", stream: ["Max", "Netflix"], free: [], rent: ["Apple TV"], buy: [] };
const movie = (i: number, o: Partial<VoteOption> = {}): VoteOption & { votes: number } => ({ itemId: `m${i}`, title: `Movie number ${i} with a fairly long title`, year: 1990 + i, runtimeSec: 6000 + i * 60, poster: `/api/poster/m${i}?w=300&s=abc`, votes: i % 3, ...o });
const set = (n: number): SetItem[] => Array.from({ length: n }, (_, i) => ({ itemId: `s${i}`, title: `Part ${i + 1}`, runtimeSec: 5400, ...(i % 2 ? {} : { poster: `/api/poster/s${i}?w=300&s=def` }) }));
const base: TvBoard = { name: "Movies", playing: [], tonight: [], vote: null, voteHere: true };
const voteOf = (options: (VoteOption & { votes: number })[]): TvBoard["vote"] => ({ open: true, options, total: options.reduce((a, o) => a + o.votes, 0), closes: "time", closesInSec: 300, tvName: "Bar" });

function build(board: TvBoard, closesAt?: number): SceneDocument {
  return buildScene({ board, venueName: "Test Venue", guestUrl: "https://venue.example.com/movies/", ...(closesAt ? { closesAt } : {}), poster: (p) => p.replace(/^\//, "") });
}

function itemsInBounds(doc: SceneDocument) {
  for (const s of doc.slides) {
    assert.ok(s.items.length <= 80, `slide ${s.id}: ${s.items.length} items`);
    for (const i of s.items as (SceneItem & { x: number; y: number; w?: number; h?: number })[]) {
      assert.ok(i.x >= 0 && i.y >= 0 && i.x + (i.w ?? 0) <= 1920 && i.y + (i.h ?? 0) <= 1080, `slide ${s.id}: ${JSON.stringify(i)} off the screen`);
      // Nothing under the captions box.
      if (i.y + (i.h ?? 40) > SCENE_CAPTIONS.y) assert.fail(`slide ${s.id}: ${JSON.stringify(i)} reaches the captions box`);
    }
  }
}

function ok(doc: SceneDocument) {
  const wire = sceneForWire(doc);
  const c = checkScene(wire, JSON.stringify(wire));
  assert.deepEqual(c.warnings, [], c.warnings.join("; "));
  assert.deepEqual(c.errors, [], c.errors.join("; "));
  itemsInBounds(doc);
  const json = JSON.stringify(doc);
  assert.doesNotMatch(json, /api_?key|X-Emby|token/i);
  // Links: posters relative to the document, and the box's QR picture. Nothing else.
  for (const s of doc.slides) for (const i of s.items) if (i.type === "image") assert.match(i.url, /^(api\/poster\/|\/__bargames\/qr\.png\?)/);
  return doc;
}

test("scene: idle, tonight's list (pages of seven), up next", () => {
  assert.equal(ok(build(base)).slides[0]!.id, "idle");
  const tonight = Array.from({ length: 9 }, (_, i) => ({ id: `t${i}`, title: `Tonight ${i}`, onNow: i === 3, ...(i === 1 ? { when: "9 pm, patio" } : {}), ...(i === 2 ? { watch } : {}) }));
  const t = ok(build({ ...base, tonight, playing: [{ tv: "Bar", title: "Now showing", paused: false, progress: 0.25, endsInSec: 3600 }] }));
  assert.deepEqual(t.slides.map((s) => s.id), ["tonight-1", "tonight-2"]);
  // On now first; the side column shows what's playing with a bar the TV moves.
  const first = JSON.stringify(t.slides[0]);
  assert.ok(first.indexOf("Tonight 3") < first.indexOf("Tonight 0"));
  const bar = t.slides[0]!.items.find((i) => i.type === "progress");
  assert.deepEqual(bar && { value: (bar as { value: number }).value, to: (bar as { to?: number }).to, seconds: (bar as { seconds?: number }).seconds }, { value: 0.25, to: 1, seconds: 3600 });
  ok(build({ ...base, tonight: tonight.slice(0, 3) }));
  const next = ok(build({ ...base, upNext: { title: "Robot night", votes: 4, tvName: "Bar", items: ["Short Circuit", "Short Circuit 2", "*batteries not included", "A", "B", "C", "D"] } }));
  assert.equal(next.slides[0]!.id, "next");
  assert.match(JSON.stringify(next), /and 2 more/);
});

test("scene: a vote with 1 to 8 options, sets and where to watch, fits every layout", () => {
  const closesAt = Date.now() + 300_000;
  for (let n = 1; n <= 8; n++) {
    const options = Array.from({ length: n }, (_, i) => (i === 1 ? movie(i, { itemId: "set-1", title: "Robot night", items: set(3), playableCount: 2, poster: undefined }) : i === 2 ? movie(i, { manual: true, watch, poster: undefined }) : movie(i)));
    const doc = ok(build({ ...base, vote: voteOf(options) }, closesAt));
    assert.equal(doc.slides.length, 1);
    const items = doc.slides[0]!.items;
    assert.ok(items.some((i) => i.type === "countdown"), `n=${n}: no countdown`);
    assert.equal(items.filter((i) => i.type === "progress").length, n, `n=${n}: one vote bar each`);
    if (n >= 3) assert.match(JSON.stringify(items), /Streaming on Max, Netflix/);
  }
  // Closing when the movie ends: words instead of a countdown.
  const doc = ok(build({ ...base, vote: { ...voteOf([movie(1), movie(2)]), closes: "movie-end", closesInSec: undefined } }));
  assert.ok(!doc.slides[0]!.items.some((i) => i.type === "countdown"));
  assert.match(JSON.stringify(doc), /Closes when this movie ends/);
});

test("GET /tv.json answers a valid scene with an ETag, and 304 when unchanged", async () => {
  const t = await startApp();
  try {
    await t.api("POST", "/api/admin/tonight", { title: "Fast Color", when: "8 pm" });
    const r = await fetch(`${t.url}/tv.json`);
    assert.equal(r.status, 200);
    const tag = r.headers.get("etag");
    assert.ok(tag);
    const doc = ok((await r.json()) as SceneDocument);
    assert.match(JSON.stringify(doc), /Fast Color/);
    const again = await fetch(`${t.url}/tv.json`, { headers: { "if-none-match": tag! } });
    assert.equal(again.status, 304);
  } finally {
    await t.close();
  }
});
