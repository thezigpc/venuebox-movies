// Sets of movies: one choice in the guest vote that plays in order, and the sets staff save.
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PublicState, SavedSet, SetItem, StaffState, TvBoard, VoteStaff } from "@movies/shared";
import { cleanSets, Store } from "../src/store.js";
import { MAX_OPTIONS, playableIds, Vote } from "../src/vote.js";
import { connect, fakeJellyfin, PASSWORD, startApp, TOKEN, type FakeJellyfin, type TestApp } from "./fakes.js";

// Every log line these tests produce: none may carry the token, the password or a link.
const lines: string[] = [];
const orig = { log: console.log, error: console.error };
before(() => {
  console.log = (...a: unknown[]) => void lines.push(a.join(" "));
  console.error = (...a: unknown[]) => void lines.push(a.join(" "));
});
after(() => {
  console.log = orig.log;
  console.error = orig.error;
  assert.deepEqual(lines.filter((l) => l.includes(TOKEN) || l.includes(PASSWORD) || l.includes("api_key")), [], "a log line carried a secret");
});

const server = (id: string, title: string, extra: Partial<SetItem> = {}): SetItem => ({ itemId: id, title, ...extra });
const typed = (title: string): SetItem => ({ itemId: `manual-${title}`, title, manual: true });
const VOTER = "voter-aaaaaaaaaaaaaaaa";

function makeVote() {
  const plays: { displayId: string; ids: string[]; label: string }[] = [];
  const v = new Vote({ tvName: () => "Bar", isPlaying: () => false, play: async (displayId, ids, label) => void plays.push({ displayId, ids, label }) });
  return { v, plays };
}

describe("a set in the vote", () => {
  test("totals, the first poster, how many are on the server", () => {
    const { v } = makeVote();
    const id = v.addSet("  Robot night  ", [typed("Home Video"), server("a", "One", { runtimeSec: 100, poster: "/p/a" }), server("b", "Two", { runtimeSec: 200, poster: "/p/b" })]);
    assert.match(id, /^set-/);
    const o = v.staffView().options[0]!;
    assert.deepEqual([o.itemId, o.title, o.runtimeSec, o.poster, o.playableCount, o.manual], [id, "Robot night", 300, "/p/a", 2, undefined]);
    assert.deepEqual(o.items!.map((i) => i.title), ["Home Video", "One", "Two"], "in the order given");
    assert.deepEqual(playableIds(o), ["a", "b"]);
  });

  test("all typed in: manual, nothing to play", () => {
    const { v } = makeVote();
    v.addSet("Home night", [typed("One"), typed("Two")]);
    const o = v.staffView().options[0]!;
    assert.deepEqual([o.manual, o.playableCount, o.runtimeSec, o.poster], [true, 0, undefined, undefined]);
    assert.deepEqual(playableIds(o), []);
  });

  test("the same name again is the same option, with the newer movies; even in a full vote", () => {
    const { v } = makeVote();
    const id = v.addSet("Robot night", [typed("One")]);
    assert.equal(v.addSet("robot NIGHT", [typed("Two"), typed("Three")]), id);
    assert.deepEqual(v.staffView().options.map((o) => [o.title, o.items!.map((i) => i.title)]), [["robot NIGHT", ["Two", "Three"]]]);
    for (let i = 1; i < MAX_OPTIONS; i++) v.addManual(`Movie ${i}`);
    assert.equal(v.addSet("Robot night", [typed("Four")]), id);
    assert.throws(() => v.addSet("Another", [typed("One")]), /up to 8 options/);
  });

  test("a typed-in movie may share a set's name", () => {
    const { v } = makeVote();
    v.addSet("Alien", [typed("Alien"), typed("Aliens")]);
    v.addManual("Alien");
    assert.equal(v.staffView().options.length, 2);
  });

  test("refused: no name, no movies, and while the vote is open", () => {
    const { v } = makeVote();
    assert.throws(() => v.addSet("   ", [typed("One")]), /Give the set a name/);
    assert.throws(() => v.addSet("Empty", []), /Add a movie/);
    assert.equal(v.staffView().options.length, 0);
    v.addManual("A");
    v.addManual("B");
    v.start({ closes: "manual", autoPlay: false });
    assert.throws(() => v.addSet("Late", [typed("One")]), /vote is open/);
  });

  test("a winning set: the server's movies play in order under its name; typed ones are named", async () => {
    const { v, plays } = makeVote();
    const id = v.addSet("Robot night", [server("a", "One"), typed("Home Video"), server("b", "Two")]);
    v.addManual("Other");
    v.start({ displayId: "atv", closes: "manual", autoPlay: false });
    v.cast(VOTER, id, "x");
    await v.close();
    assert.deepEqual(v.publicView()!.winner!.items, ["One", "Home Video", "Two"]);
    assert.match(v.staffView().note ?? "", /won't play: Home Video\./);
    assert.equal(plays.length, 0, "it waits for staff");
    await v.playWinner();
    assert.deepEqual(plays, [{ displayId: "atv", ids: ["a", "b"], label: "Robot night" }]);
  });

  test("a winning set that is all typed in is announced, never played", async () => {
    const { v, plays } = makeVote();
    const id = v.addSet("Home night", [typed("One"), typed("Two")]);
    v.addManual("Other");
    v.start({ displayId: "atv", closes: "manual", autoPlay: true });
    v.cast(VOTER, id, "x");
    await v.close();
    assert.equal(plays.length, 0);
    assert.match(v.staffView().note ?? "", /put it on yourself/);
    assert.deepEqual([v.publicView()!.winner!.manual, v.publicView()!.winner!.items], [true, ["One", "Two"]]);
    await assert.rejects(() => v.playWinner(), /can't start by itself/);
  });
});

describe("a list of movies on a TV", () => {
  let jf: FakeJellyfin;
  let t: TestApp;
  beforeEach(async () => {
    jf = await fakeJellyfin();
    t = await startApp();
    await connect(t, jf);
  });
  afterEach(async () => {
    await t.close();
    await jf.close();
  });
  const now = async () => (await t.api<StaffState>("GET", "/api/admin/state")).body.tvs.find((x) => x.displayId === "atv")!.now;
  const finish = async (duration: number) => {
    t.tvs.statuses.set("atv", { state: "playing", position: duration - 5, duration });
    await t.app.player.tick();
    t.tvs.statuses.set("atv", { state: "stopped", position: duration });
    await t.app.player.tick();
  };

  test("plays them in the order given, one after another", async () => {
    const r = await t.app.player.playList("atv", ["m2", "e1", "m1"], "Robot night", { resume: false });
    assert.equal(r.title, "Plain Movie");
    assert.equal((await now())!.upNext, "2 more from Robot night");
    await finish(5400);
    assert.equal(t.tvs.plays.at(-1)!.args.title, "The Show: Episode 1");
    assert.equal((await now())!.upNext, "1 more from Robot night");
    await finish(1800);
    assert.equal(t.tvs.plays.at(-1)!.args.title, "Big Movie");
    assert.equal(t.tvs.plays.at(-1)!.args.startAt, undefined, "from the beginning, whatever the resume point");
    assert.equal((await now())!.upNext, undefined);
    assert.equal(t.tvs.plays.length, 3);
  });

  test("one movie is a plain play; an empty list is refused", async () => {
    await t.app.player.playList("atv", ["m2"], "Robot night", { resume: false });
    assert.equal((await now())!.upNext, undefined);
    await assert.rejects(() => t.app.player.playList("atv", [], "Nothing"), /nothing to play/);
  });

  test("a vote's winning set plays through the app", async () => {
    await t.api("POST", "/api/admin/vote/options", { set: { name: "Robot night", items: [{ itemId: "m2" }, { title: "Home Video" }, { itemId: "m1" }] } });
    await t.api("POST", "/api/admin/vote/options", { itemId: "e1" });
    await t.api("POST", "/api/admin/vote/open", { displayId: "atv", closes: "manual" });
    const id = (await t.api<StaffState>("GET", "/api/admin/state")).body.vote.options[0]!.itemId;
    await fetch(`${t.url}/api/public/vote`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ voter: VOTER, itemId: id }) });
    await t.api("POST", "/api/admin/vote/close");
    assert.equal(t.tvs.plays.length, 0, "nothing starts until staff press play");
    assert.equal((await t.api("POST", "/api/admin/vote/play")).status, 200);
    assert.equal(t.tvs.plays.at(-1)!.args.title, "Plain Movie");
    assert.equal((await now())!.upNext, "1 more from Robot night");
  });
});

describe("sets through the app", () => {
  let jf: FakeJellyfin;
  let t: TestApp;
  beforeEach(async () => {
    jf = await fakeJellyfin();
    t = await startApp();
  });
  afterEach(async () => {
    await t.close();
    await jf.close();
  });
  const state = async () => (await t.api<StaffState>("GET", "/api/admin/state")).body;
  const saveSet = (name: string, items: unknown) => t.api<{ value: SavedSet[]; error?: string }>("POST", "/api/admin/sets", { name, items });
  const addOption = (body: unknown) => t.api<{ value: VoteStaff; error?: string }>("POST", "/api/admin/vote/options", body);

  test("save, replace by name in any case, delete", async () => {
    await connect(t, jf);
    const a = await saveSet("Robot night", [{ itemId: "m2" }, { title: "Home Video" }]);
    assert.equal(a.status, 200);
    const first = a.body.value[0]!;
    assert.deepEqual(first.items.map((i) => [i.title, !!i.manual]), [["Plain Movie", false], ["Home Video", true]]);
    assert.deepEqual([first.items[0]!.itemId, first.items[0]!.year, first.items[0]!.runtimeSec], ["m2", 2010, 5400]);
    assert.match(first.items[0]!.poster ?? "", /^\/api\/poster\/m2\?/);
    const b = await saveSet("ROBOT NIGHT", [{ itemId: "m1" }]);
    assert.deepEqual(b.body.value.map((s) => [s.id, s.name, s.items.map((i) => i.title)]), [[first.id, "ROBOT NIGHT", ["Big Movie"]]]);
    await saveSet("Other", [{ title: "X" }]);
    const c = await t.api<{ value: SavedSet[] }>("DELETE", `/api/admin/sets/${first.id}`);
    assert.deepEqual(c.body.value.map((s) => s.name), ["Other"]);
    assert.deepEqual((await state()).sets.map((s) => s.name), ["Other"]);
    assert.equal((await fetch(`${t.url}/api/admin/sets`, { method: "POST" })).status, 401);
  });

  test("tonight's list from the library: title, year and poster, no id and no link for guests", async () => {
    assert.equal((await t.api("POST", "/api/admin/tonight", { itemId: "m2" })).status, 409, "needs the media server");
    await connect(t, jf);
    const r = await t.api<{ value: { title: string; year?: number; poster?: string; when?: string }[] }>("POST", "/api/admin/tonight", { itemId: "m2", when: "9 pm" });
    assert.equal(r.status, 200);
    const e = r.body.value[0]!;
    assert.deepEqual([e.title, e.year, e.when], ["Plain Movie", 2010, "9 pm"]);
    assert.match(e.poster ?? "", /^\/api\/poster\/m2\?/);
    await t.api("POST", "/api/admin/tonight", { title: "Typed One" });
    const pub = await (await fetch(`${t.url}/api/public/state`)).text();
    assert.ok(!pub.includes("\"itemId\"") && !/https?:\/\//.test(pub) && !/api_?key/i.test(pub), "titles and signed poster paths only");
    assert.deepEqual((JSON.parse(pub) as PublicState).tonight.map((x) => x.title), ["Plain Movie", "Typed One"]);
  });

  test("refused: no name, no movies, a movie with no name, a collection", async () => {
    await connect(t, jf);
    assert.equal((await saveSet("  ", [{ title: "X" }])).status, 400);
    assert.equal((await saveSet("A", [])).status, 400);
    assert.equal((await saveSet("A", [{ title: " " }])).status, 400);
    const col = await saveSet("A", [{ itemId: "b1" }]);
    assert.equal(col.status, 400);
    assert.match(col.body.error ?? "", /isn't a movie/);
    const add = await addOption({ set: { name: "A", items: [{ itemId: "b1" }] } });
    assert.equal(add.status, 400);
    assert.deepEqual([(await state()).sets, (await state()).vote.options], [[], []]);
  });

  test("saved sets survive a restart; bad entries are dropped", async () => {
    await saveSet("Home night", [{ title: "One" }, { title: "Two" }]);
    const file = path.join(t.dir, "settings.json");
    const settings = JSON.parse(await readFile(file, "utf8")) as { sets: unknown[] };
    settings.sets.push(null, { id: "x" }, { id: "y", name: "Empty", items: [] }, { id: "z", name: " ", items: [{ itemId: "i", title: "T" }] });
    await writeFile(file, JSON.stringify(settings));
    const again = new Store(t.dir);
    await again.init();
    assert.deepEqual(again.settings.sets.map((s) => [s.name, s.items.map((i) => i.title)]), [["Home night", ["One", "Two"]]]);
    assert.deepEqual(cleanSets("nonsense"), []);
    assert.deepEqual(cleanSets([{ id: "a", name: "A", items: [{ itemId: "i", title: "T" }, { title: "no id" }, 4] }])[0]!.items, [{ itemId: "i", title: "T" }]);
  });

  test("a set in the vote: the server's movies and typed ones mixed, or a saved one", async () => {
    await connect(t, jf);
    const a = await addOption({ set: { name: "Mixed", items: [{ itemId: "m1" }, { title: "Home Video" }, { itemId: "m2" }] } });
    assert.equal(a.status, 200);
    const o = a.body.value.options[0]!;
    assert.deepEqual(o.items!.map((i) => i.title), ["Big Movie", "Home Video", "Plain Movie"]);
    assert.deepEqual([o.playableCount, o.runtimeSec], [2, 12600]);
    assert.deepEqual((await state()).sets, [], "an ad hoc set isn't saved");
    const saved = (await saveSet("Kept", [{ title: "Three" }])).body.value[0]!;
    const b = await addOption({ setId: saved.id });
    assert.deepEqual(b.body.value.options.map((x) => x.title), ["Mixed", "Kept"]);
    const gone = await addOption({ setId: "nope" });
    assert.equal(gone.status, 400);
    assert.match(gone.body.error ?? "", /gone/);
  });

  test("the guest page and the TV screen carry the titles, never a link", async () => {
    await connect(t, jf);
    await addOption({ set: { name: "Robot night", items: [{ itemId: "m1" }, { itemId: "m2" }] } });
    await addOption({ title: "Other" });
    await t.api("POST", "/api/admin/vote/open", { displayId: "atv", closes: "manual" });
    const clean = (v: unknown) => {
      const text = JSON.stringify(v);
      assert.ok(!text.includes("http") && !text.includes("api_key") && !text.includes("ApiKey") && !text.includes(TOKEN) && !text.includes("127.0.0.1"), "no link, key or server address");
    };
    const pub = async () => (await (await fetch(`${t.url}/api/public/state`)).json()) as PublicState;
    const board = async () => (await (await fetch(`${t.url}/api/public/board`)).json()) as TvBoard;
    const open = await pub();
    assert.deepEqual(open.vote!.options[0]!.items!.map((i) => i.title), ["Big Movie", "Plain Movie"]);
    clean(open);
    const b = await board();
    assert.deepEqual(b.vote!.options[0]!.items!.map((i) => i.title), ["Big Movie", "Plain Movie"]);
    clean(b);
    await fetch(`${t.url}/api/public/vote`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ voter: VOTER, itemId: open.vote!.options[0]!.itemId }) });
    await t.api("POST", "/api/admin/vote/close");
    const after = await board();
    assert.deepEqual(after.upNext!.items, ["Big Movie", "Plain Movie"]);
    assert.deepEqual((await pub()).vote!.winner!.items, ["Big Movie", "Plain Movie"]);
    clean(after);
    clean(await pub());
  });

  test("with no media server: typed sets are saved, voted on and announced", async () => {
    assert.equal((await state()).ready, false);
    const refused = await addOption({ set: { name: "A", items: [{ itemId: "m1" }] } });
    assert.equal(refused.status, 409, "a server movie needs the server");
    assert.equal((await saveSet("Home night", [{ title: "One" }])).status, 200);
    assert.equal((await addOption({ set: { name: "Robots", items: [{ title: "Two" }, { title: "Three" }] } })).status, 200);
    await addOption({ setId: (await state()).sets[0]!.id });
    assert.equal((await t.api("POST", "/api/admin/vote/open", { closes: "manual" })).status, 200);
    const id = (await state()).vote.options[0]!.itemId;
    await fetch(`${t.url}/api/public/vote`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ voter: VOTER, itemId: id }) });
    await t.api("POST", "/api/admin/vote/close");
    const s = await state();
    assert.deepEqual([s.vote.winner!.title, s.vote.winner!.items], ["Robots", ["Two", "Three"]]);
    assert.equal(t.tvs.plays.length, 0);
  });

  test("search results and a collection's movies come with their runtime", async () => {
    await connect(t, jf);
    const s = await t.api<{ value: { runtimeSec?: number }[] }>("GET", "/api/admin/search?q=plain");
    assert.equal(s.body.value[0]!.runtimeSec, 5400);
    const c = await t.api<{ value: { children: { runtimeSec?: number }[] } }>("GET", "/api/admin/items/b1");
    assert.deepEqual(c.body.value.children.map((x) => x.runtimeSec), [7200, 5400]);
  });
});
