// The box scene step "Open a movie vote" (x-vote-open, SDK 0.32.0) against a fake box core and
// a fake Jellyfin, the random movies it tops the vote up with, and the manifest that offers it.
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanSceneArgs, validateManifest } from "@bargames/sdk";
import type { BarGames } from "@bargames/sdk/server";
import type { PublicState, StaffState, VoteStaff } from "@movies/shared";
import { registerSceneActions } from "../src/sceneActions.js";
import { JellyfinSource } from "../src/sources/jellyfin.js";
import { createHttp } from "../src/http.js";
import { Vote } from "../src/vote.js";
import { connect, CORE_TOKEN, fakeCore, fakeJellyfin, MOVIES, startApp, TOKEN, type FakeCore, type FakeJellyfin, type TestApp } from "./fakes.js";

// Every log line these tests produce: none may carry the token or a link.
const lines: string[] = [];
const orig = { log: console.log, error: console.error };
before(() => {
  console.log = (...a: unknown[]) => void lines.push(a.join(" "));
  console.error = (...a: unknown[]) => void lines.push(a.join(" "));
});
after(() => {
  console.log = orig.log;
  console.error = orig.error;
  assert.deepEqual(lines.filter((l) => l.includes(TOKEN) || l.includes("http://")), [], "a log line carried the token or a link");
});

type Answer = { ok: boolean; message: string };

let jf: FakeJellyfin;
let core: FakeCore;
let t: TestApp;

const unwatched = (id: string, name: string) => ({ Id: id, Name: name, Type: "Movie", ProductionYear: 2000, ImageTags: { Primary: "t" }, UserData: { Played: false } });
const extra = () => [unwatched("m3", "Third Movie"), unwatched("m4", "Fourth Movie"), unwatched("m5", "Fifth Movie"), unwatched("m6", "Sixth Movie"), unwatched("m7", "Seventh Movie")];

async function open(args: Record<string, unknown> = { displayId: "atv" }): Promise<Answer> {
  const r = await fetch(t.url + "/__bargames/command", { method: "POST", headers: { authorization: `Bearer ${CORE_TOKEN}`, "content-type": "application/json" }, body: JSON.stringify({ command: "x-vote-open", args }) });
  return (await r.json()) as Answer;
}
const vote = async (): Promise<VoteStaff> => (await t.api<StaffState>("GET", "/api/admin/state")).body.vote;
const titles = (v: VoteStaff) => v.options.map((o) => o.title);
const stage = (body: { itemId?: string; title?: string }) => t.api("POST", "/api/admin/vote/options", body);

beforeEach(async () => {
  jf = await fakeJellyfin();
  jf.movies.push(...extra());
  core = await fakeCore();
  t = await startApp({ core });
});
afterEach(async () => {
  await t.close();
  await core.close();
  await jf.close();
});

describe("x-vote-open", () => {
  test("nothing lined up: four random unwatched movies, a timed vote on that TV", async () => {
    await connect(t, jf);
    const r = await open();
    assert.deepEqual(r, { ok: true, message: "Vote open on Bar Apple TV: 4 movies, closes in 10 min." });
    const v = await vote();
    assert.deepEqual([v.open, v.displayId, v.closes, v.autoPlay], [true, "atv", "time", false]);
    assert.ok(v.closesInSec! > 590 && v.closesInSec! <= 600);
    assert.deepEqual(titles(v), ["Big Movie", "Third Movie", "Fourth Movie", "Fifth Movie"]);
    assert.equal(v.options[0]!.year, 2021);
    assert.match(v.options[0]!.poster!, /api\/poster\/m1\?/, "the app's own signed poster path");
    assert.equal(t.tvs.plays.length, 0, "opening a vote plays nothing");

    const pub = (await (await fetch(t.url + "/api/public/state")).json()) as PublicState;
    assert.equal(pub.vote?.open, true);
    const all = JSON.stringify(pub);
    assert.ok(!all.includes(TOKEN) && !all.includes(jf.url));
  });

  test("what staff lined up stays, typed-in ones too, and is topped up without doubles", async () => {
    await connect(t, jf);
    await stage({ title: "Our Home Video" });
    await stage({ itemId: "m1" });
    const r = await open({ displayId: "roku", movies: 4, minutes: 5 });
    assert.deepEqual(r, { ok: true, message: "Vote open on Patio Roku: 4 movies, closes in 5 min." });
    assert.deepEqual(titles(await vote()), ["Our Home Video", "Big Movie", "Third Movie", "Fourth Movie"]);
  });

  test("more lined up than asked for: all of them stay, and the library isn't asked", async () => {
    await connect(t, jf);
    for (const title of ["One", "Two", "Three"]) await stage({ title });
    const asked = jf.requests.length;
    const r = await open({ displayId: "atv", movies: 2 });
    assert.match(r.message, /: 3 movies,/);
    assert.deepEqual(titles(await vote()), ["One", "Two", "Three"]);
    assert.ok(!jf.requests.slice(asked).some((q) => q.path.includes("sortBy=Random")));
  });

  test("minutes 0: open until staff close it", async () => {
    await connect(t, jf);
    const r = await open({ displayId: "atv", movies: 2, minutes: 0 });
    assert.deepEqual(r, { ok: true, message: "Vote open on Bar Apple TV: 2 movies, open until staff close it." });
    const v = await vote();
    assert.deepEqual([v.closes, v.closesInSec], ["manual", undefined]);
  });

  test("out-of-range or odd args are clamped or defaulted", async () => {
    await connect(t, jf);
    const r = await open({ displayId: "atv", movies: 50, minutes: 999 });
    assert.equal(r.message, "Vote open on Bar Apple TV: 6 movies, closes in 120 min.");
    await t.api("DELETE", "/api/admin/vote");
    assert.equal((await open({ displayId: "atv", movies: "6", minutes: null })).message, "Vote open on Bar Apple TV: 4 movies, closes in 10 min.");
  });

  test("the winner starts by itself only when autoPlay is literally true", async () => {
    await connect(t, jf);
    for (const autoPlay of ["true", 1, undefined, false]) {
      const r = await open({ displayId: "atv", autoPlay });
      assert.equal(r.ok, true);
      assert.ok(!r.message.includes("by itself"));
      assert.equal((await vote()).autoPlay, false, String(autoPlay));
      await t.api("DELETE", "/api/admin/vote");
    }
    const r = await open({ displayId: "atv", autoPlay: true });
    assert.equal(r.message, "Vote open on Bar Apple TV: 4 movies, closes in 10 min. The winner starts by itself.");
    assert.equal((await vote()).autoPlay, true);
  });

  test("refused while a vote is open, and while its winner waits (which stays)", async () => {
    await connect(t, jf);
    assert.equal((await open()).ok, true);
    assert.deepEqual(await open(), { ok: false, message: "A movie vote is already open." });

    const first = (await vote()).options[0]!;
    await fetch(t.url + "/api/public/vote", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ voter: "voter-aaaaaaaaaaaaaaaa", itemId: first.itemId }) });
    await t.api("POST", "/api/admin/vote/close");
    assert.equal((await vote()).winner?.title, first.title);
    assert.deepEqual(await open(), { ok: false, message: "The last vote's winner is still waiting: play it or clear it on the staff page first." });
    const v = await vote();
    assert.deepEqual([v.open, v.winner?.title], [false, first.title]);
    assert.equal(t.tvs.plays.length, 0, "the winner waits for staff");
  });

  test("refused when not connected, with no TV, and for a TV the box doesn't list", async () => {
    assert.deepEqual(await open(), { ok: false, message: "Movies isn't connected to a media server." });
    assert.deepEqual(await open({}), { ok: false, message: "Pick the TV the winner plays on." });
    await connect(t, jf);
    await stage({ title: "Our Home Video" });
    assert.deepEqual(await open({ displayId: "nope" }), { ok: false, message: "The box doesn't list that TV." });
    const v = await vote();
    assert.deepEqual([v.open, titles(v)], [false, ["Our Home Video"]], "only what staff lined up is left");
  });

  test("a library too small for a vote", async () => {
    jf.movies = [MOVIES[0]!];
    await connect(t, jf);
    assert.deepEqual(await open(), { ok: false, message: "There's no movie to vote on in the library." });
    assert.deepEqual(titles(await vote()), []);
    jf.movies = [];
    assert.equal((await open()).ok, false);
  });

  test("the media server's trouble is said in a sentence", async () => {
    await connect(t, jf);
    await jf.close();
    const r = await open();
    assert.equal(r.ok, false);
    assert.match(r.message, /^The vote didn't open: /);
    assert.ok(!r.message.includes(TOKEN) && !r.message.includes(jf.url));
    assert.equal((await vote()).open, false);
  });
});

describe("x-vote-open with saved sets", () => {
  const save = (name: string, items: unknown[] = [{ title: `${name} 1` }, { title: `${name} 2` }]) => t.api("POST", "/api/admin/sets", { name, items });

  test("saved sets first, then random movies up to the number asked", async () => {
    await connect(t, jf);
    await save("Robot night", [{ itemId: "m2" }]);
    await save("Home night");
    const r = await open({ displayId: "atv", movies: 4, sets: 2 });
    assert.deepEqual(r, { ok: true, message: "Vote open on Bar Apple TV: 4 options (2 sets), closes in 10 min." });
    const v = await vote();
    assert.deepEqual(titles(v).slice(0, 2).sort(), ["Home night", "Robot night"], "picked at random");
    assert.deepEqual(titles(v).slice(2), ["Big Movie", "Third Movie"]);
    assert.equal(t.tvs.plays.length, 0);
  });

  test("only as many sets as asked, never more than the options; a lined-up set isn't doubled", async () => {
    await connect(t, jf);
    for (const n of ["A", "B", "C"]) await save(n);
    await t.api("POST", "/api/admin/vote/options", { setId: (await t.api<StaffState>("GET", "/api/admin/state")).body.sets[0]!.id });
    const r = await open({ displayId: "atv", movies: 2, sets: 6 });
    assert.equal(r.message, "Vote open on Bar Apple TV: 2 sets, closes in 10 min.");
    assert.equal(new Set(titles(await vote())).size, 2);
    assert.equal(titles(await vote())[0], "A");
  });

  test("no media server: enough saved sets open the vote", async () => {
    await save("A");
    await save("B");
    const r = await open({ displayId: "atv", movies: 4, sets: 2 });
    assert.deepEqual(r, { ok: true, message: "Vote open on Bar Apple TV: 2 sets, closes in 10 min." });
    assert.equal((await vote()).open, true);
  });

  test("no media server and too few sets: refused, and nothing is left behind", async () => {
    await save("A");
    assert.deepEqual(await open({ displayId: "atv", sets: 3 }), { ok: false, message: "There aren't enough saved sets, and Movies isn't connected to a media server." });
    assert.deepEqual(titles(await vote()), []);
  });

  test("a vote that fails to open removes the sets it added, and only those", async () => {
    await save("A");
    await save("B");
    await stage({ title: "Our Home Video" });
    assert.deepEqual(await open({ displayId: "nope", movies: 3, sets: 2 }), { ok: false, message: "The box doesn't list that TV." });
    assert.deepEqual(titles(await vote()), ["Our Home Video"]);
  });

  test("the media server failing removes the sets too", async () => {
    await connect(t, jf);
    await save("A");
    await jf.close();
    const r = await open({ displayId: "atv", sets: 1 });
    assert.match(r.message, /^The vote didn't open: /);
    assert.deepEqual(titles(await vote()), []);
  });
});

describe("x-vote-open timing", () => {
  function setup(randomMovies: () => Promise<never[]>) {
    let handler!: (c: { args: Record<string, unknown> }) => Promise<Answer>;
    const bg = { onCommand: (_: string, h: typeof handler) => void (handler = h) } as unknown as BarGames;
    const v = new Vote({ tvName: () => "Bar", isPlaying: () => false, play: async () => undefined });
    registerSceneActions({ bg, vote: v, source: () => ({ randomMovies }) as never, ready: () => true, tvs: async () => [], answerWithinMs: 50 });
    return { v, run: () => handler({ args: { displayId: "atv" } }) };
  }

  const sets = ["First", "Second", "Third"].map((name) => ({ id: name, name, items: [{ itemId: `manual-${name}`, title: name, manual: true }] }));

  test("the shuffle picks the sets", async () => {
    let handler!: (c: { args: Record<string, unknown> }) => Promise<Answer>;
    const bg = { onCommand: (_: string, h: typeof handler) => void (handler = h) } as unknown as BarGames;
    const v = new Vote({ tvName: () => "Bar", isPlaying: () => false, play: async () => undefined });
    registerSceneActions({ bg, vote: v, source: () => ({}) as never, ready: () => false, tvs: async () => [], savedSets: () => sets, shuffle: (a) => [...a].reverse() });
    assert.equal((await handler({ args: { displayId: "atv", movies: 4, sets: 2 } })).message, "Vote open on Bar: 2 sets, closes in 10 min.");
    assert.deepEqual(v.staffView().options.map((o) => o.title), ["Third", "Second"]);
  });

  test("a slow media server leaves no set behind", async () => {
    let handler!: (c: { args: Record<string, unknown> }) => Promise<Answer>;
    const bg = { onCommand: (_: string, h: typeof handler) => void (handler = h) } as unknown as BarGames;
    const v = new Vote({ tvName: () => "Bar", isPlaying: () => false, play: async () => undefined });
    const source = () => ({ randomMovies: () => new Promise((r) => setTimeout(() => r([]), 200)) }) as never;
    registerSceneActions({ bg, vote: v, source, ready: () => true, tvs: async () => [], savedSets: () => sets, answerWithinMs: 50 });
    assert.equal((await handler({ args: { displayId: "atv", sets: 2 } })).message, "The media server didn't answer in time.");
    assert.equal(v.staffView().options.length, 0);
    await new Promise((r) => setTimeout(r, 250));
  });

  test("a slow media server: answered in time, no vote opened", async () => {
    const s = setup(() => new Promise((r) => setTimeout(() => r([]), 200)));
    assert.deepEqual(await s.run(), { ok: false, message: "The media server didn't answer in time." });
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(s.v.staffView().open, false, "a late answer opens nothing");
  });

  test("a vote staff opened while the library answered is left alone", async () => {
    let s!: ReturnType<typeof setup>;
    s = setup(async () => {
      s.v.addManual("One");
      s.v.addManual("Two");
      s.v.start({ closes: "manual", autoPlay: false });
      return [];
    });
    assert.deepEqual(await s.run(), { ok: false, message: "A movie vote is already open." });
    assert.equal(s.v.staffView().options.length, 2);
  });
});

describe("random movies", () => {
  const source = () => new JellyfinSource({ http: createHttp(), baseUrl: () => jf.url, auth: () => ({ token: TOKEN, userId: "u1" }), deviceId: () => "d", deviceName: () => "n", version: "0", posterPath: (id) => `/p/${id}` });

  test("movies only, unwatched before watched, no doubles", async () => {
    const few = await source().randomMovies(3);
    assert.deepEqual(few.map((c) => c.id), ["m1", "m3", "m4"]);
    assert.equal(jf.requests.length, 1, "enough unwatched: watched ones aren't asked for");
    assert.match(jf.requests[0]!.path, /includeItemTypes=Movie&sortBy=Random&isPlayed=false.*limit=3/);

    const all = await source().randomMovies(20);
    assert.deepEqual(all.map((c) => c.id), ["m1", "m3", "m4", "m5", "m6", "m7", "m2"]);
    assert.equal(all.at(-1)!.played, true);
    assert.equal(new Set(all.map((c) => c.id)).size, all.length);
    assert.ok(all.every((c) => c.kind === "movie"), "no episodes");
    assert.equal(all[0]!.poster, "/p/m1");
  });
});

describe("the manifest", () => {
  const manifest = JSON.parse(readFileSync(new URL("../../bargames.json", import.meta.url), "utf8")) as Record<string, unknown>;

  test("offers the scene step and the cast link, and the SDK takes it as it is", () => {
    const r = validateManifest(manifest);
    assert.ok(r.ok, JSON.stringify(r));
    // The only warning a release by tag gets; nothing about the new fields.
    assert.deepEqual(r.warnings.filter((w) => !w.startsWith("image: not pinned by digest")), []);
    const m = r.manifest;
    assert.ok(m.commands?.includes("x-vote-open"));
    for (const c of ["media_list", "media_play", "media_stop"]) assert.ok(m.commands?.includes(c));
    const step = m.sceneActions![0]!;
    assert.deepEqual([step.command, step.tv], ["x-vote-open", "one"]);
    assert.deepEqual(cleanSceneArgs(step, {}), { movies: 4, sets: 0, minutes: 10, autoPlay: false });
    assert.deepEqual(m.adminLinks, [{ path: "/staff#tv={tv}", name: "Pick a movie", onCast: true, autoOpen: true }]);
  });

  test("the cast link's TV id comes through the page's hash", () => {
    // The box puts encodeURIComponent(id) in "{tv}"; the staff page reads it with URLSearchParams.
    for (const id of ["airplay:AA:BB", "roku:2", "a b+c&d=#%"]) assert.equal(new URLSearchParams(`tv=${encodeURIComponent(id)}`).get("tv"), id);
  });
});
