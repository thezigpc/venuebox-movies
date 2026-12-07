// The movie catalog (TMDB): the venue's own key, search beyond the library, where to watch, and
// catalog movies in the vote, sets and tonight's list. A fake TMDB stands in: never the real one.
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { cleanWatch, redact, watchLine, type CatalogSearch, type CatalogStatus, type PublicState, type SavedSet, type StaffState, type TonightEntry, type VoteStaff, type WatchInfo } from "@movies/shared";
import { sameMovie } from "../src/catalog.js";
import { posterPath } from "../src/posters.js";
import { Store } from "../src/store.js";
import { connect, fakeJellyfin, startApp, type FakeJellyfin, type TestApp } from "./fakes.js";

// Made-up keys: the fake TMDB knows them, nothing else does.
const V3_KEY = "fakev3key0123456789abcdef";
const V4_KEY = "eyJfake.v4token.0123456789";
const BASE = "https://tmdb.test/3";
const IMAGES = "https://images.tmdb.test/t/p";
const IMAGE = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7]);
const VOTER = "voter-aaaaaaaaaaaaaaaa";

// Every log line these tests produce: none may carry a key.
const lines: string[] = [];
const orig = { log: console.log, error: console.error };
before(() => {
  console.log = (...a: unknown[]) => void lines.push(a.join(" "));
  console.error = (...a: unknown[]) => void lines.push(a.join(" "));
});
after(() => {
  console.log = orig.log;
  console.error = orig.error;
  assert.deepEqual(lines.filter((l) => l.includes(V3_KEY) || l.includes(V4_KEY) || l.includes("api_key=fake")), [], "a log line carried a key");
});

type J = Record<string, unknown>;
const providers = (names: string[]) => names.map((provider_name) => ({ provider_name }));
const MOVIES: J[] = [
  {
    id: 101,
    title: "Far Away Film",
    release_date: "1999-04-01",
    runtime: 100,
    overview: "Somewhere else.",
    poster_path: "/far.jpg",
    "watch/providers": {
      results: {
        US: { flatrate: providers(["Netflix"]), free: providers(["Pluto TV"]), ads: providers(["Tubi", "Pluto TV"]), rent: providers(["Apple TV"]), buy: providers(["Apple TV", "Google Play"]) },
        CA: { flatrate: providers(["Crave"]) },
      },
    },
  },
  { id: 102, title: "Plain Movie", release_date: "2010-06-01", runtime: 90, poster_path: "/plain.jpg", "watch/providers": { results: { US: { rent: providers(["Apple TV"]) } } } },
  { id: 103, title: "Far Side", release_date: "2005-01-01", runtime: 95, poster_path: null, "watch/providers": { results: { GB: { flatrate: providers(["BBC iPlayer"]) } } } },
  { id: 104, title: "Plain Movie", release_date: "1950-01-01", runtime: 80, "watch/providers": { results: {} } },
  { id: 105, title: "Adult Thing", release_date: "2001-01-01", adult: true },
];

interface FakeTmdb {
  fetch: typeof fetch;
  /** Every request: its path and query, and its Authorization header. */
  requests: { path: string; query: URLSearchParams; auth: string }[];
  /** Answer every API request with this status (not the images). */
  failWith: number | null;
}

function fakeTmdb(): FakeTmdb {
  const tm: FakeTmdb = {
    requests: [],
    failWith: null,
    fetch: async (input, init) => {
      const u = new URL(String(input));
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const auth = headers.authorization ?? "";
      const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
      if (u.href.startsWith(IMAGES)) {
        tm.requests.push({ path: u.pathname, query: u.searchParams, auth });
        return /\/w\d+\/far\.jpg$/.test(u.pathname) ? new Response(IMAGE, { headers: { "content-type": "image/jpeg" } }) : new Response("", { status: 404 });
      }
      assert.ok(u.href.startsWith(BASE), `only the fake TMDB: ${u.origin}`);
      const p = u.pathname.slice(new URL(BASE).pathname.length);
      tm.requests.push({ path: p, query: u.searchParams, auth });
      const good = u.searchParams.get("api_key") === V3_KEY || auth === `Bearer ${V4_KEY}`;
      if (!good) return json({ status_message: "Invalid API key" }, 401);
      if (tm.failWith) return json({}, tm.failWith);
      if (p === "/configuration") return json({ images: {} });
      if (p === "/search/movie") {
        const q = (u.searchParams.get("query") ?? "").toLowerCase();
        return json({ results: MOVIES.filter((m) => String(m.title).toLowerCase().includes(q)).map(({ "watch/providers": _w, runtime: _r, ...m }) => m) });
      }
      const one = /^\/movie\/(\d+)$/.exec(p);
      if (one) {
        const m = MOVIES.find((x) => x.id === Number(one[1]));
        return m ? json(m) : json({}, 404);
      }
      return json({}, 404);
    },
  };
  return tm;
}

describe("the TMDB key", () => {
  let tm: FakeTmdb;
  let t: TestApp;
  beforeEach(async () => {
    tm = fakeTmdb();
    t = await startApp({ tmdb: { fetch: tm.fetch, base: BASE, imageBase: IMAGES } });
  });
  afterEach(() => t.close());
  const save = (body: unknown) => t.api<{ value: CatalogStatus; error?: string }>("PUT", "/api/admin/catalog", body);
  const status = async () => (await t.api<StaffState>("GET", "/api/admin/state")).body.catalog;

  test("a bad key is refused and nothing is saved", async () => {
    const r = await save({ key: "wrong-key" });
    assert.equal(r.status, 400);
    assert.match(r.body.error ?? "", /refused/);
    assert.equal((await status()).keySet, false);
    assert.equal(tm.requests.at(-1)!.path, "/configuration");
    assert.equal((await save({ key: "has spaces in it" })).status, 400, "not a key's shape: not even sent");
    assert.equal(tm.requests.length, 1);
  });

  test("a v3 key goes as api_key; the pages only see keySet", async () => {
    const r = await save({ key: ` ${V3_KEY} ` });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.value, { provider: "tmdb", keySet: true, scope: "both", region: "US", on: true });
    assert.equal(tm.requests.at(-1)!.query.get("api_key"), V3_KEY);
    assert.equal(tm.requests.at(-1)!.auth, "");
    const state = await t.api("GET", "/api/admin/state");
    assert.ok(!JSON.stringify(state.body).includes(V3_KEY), "the state never carries the key");
    assert.equal((await status()).keySet, true);
  });

  test("a v4 read token goes as a Bearer header", async () => {
    assert.equal((await save({ key: V4_KEY })).status, 200);
    const last = tm.requests.at(-1)!;
    assert.equal(last.auth, `Bearer ${V4_KEY}`);
    assert.equal(last.query.get("api_key"), null);
    await t.api("GET", "/api/admin/catalog/search?q=far");
    assert.ok(tm.requests.slice(1).every((x) => x.auth === `Bearer ${V4_KEY}` && !x.query.has("api_key")));
  });

  test("the key survives a restart (secrets.json), and DELETE removes it", async () => {
    await save({ key: V3_KEY });
    const again = new Store(t.dir);
    await again.init();
    assert.deepEqual(again.secrets.tmdb, { key: V3_KEY });
    assert.ok((await readFile(path.join(t.dir, "secrets.json"), "utf8")).includes(V3_KEY), "in secrets.json");
    assert.ok(!(await readFile(path.join(t.dir, "settings.json"), "utf8").catch(() => "")).includes(V3_KEY), "not in settings.json");
    const r = await t.api<{ value: CatalogStatus }>("DELETE", "/api/admin/catalog/key");
    assert.equal(r.body.value.keySet, false);
    assert.equal(r.body.value.on, false);
    const later = new Store(t.dir);
    await later.init();
    assert.equal(later.secrets.tmdb, null);
  });

  test("scope and country: checked, saved, and a bad country leaves a new key unsaved", async () => {
    assert.deepEqual((await save({ scope: "library", region: "ca" })).body.value, { provider: "tmdb", keySet: false, scope: "library", region: "CA", on: false });
    assert.equal((await save({ region: "Canada" })).status, 400);
    assert.equal((await save({ scope: "everything" })).status, 400);
    assert.equal((await save({ key: V3_KEY, region: "X" })).status, 400);
    assert.equal((await status()).keySet, false);
    assert.equal(tm.requests.length, 0);
    const again = new Store(t.dir);
    await again.init();
    assert.deepEqual(again.settings.catalog, { scope: "library", region: "CA" });
  });

  test("signed in only", async () => {
    assert.equal((await fetch(`${t.url}/api/admin/catalog`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: V3_KEY }) })).status, 401);
    assert.equal((await fetch(`${t.url}/api/admin/catalog/search?q=far`)).status, 401);
  });
});

describe("searching the catalog", () => {
  let tm: FakeTmdb;
  let t: TestApp;
  let jf: FakeJellyfin;
  beforeEach(async () => {
    tm = fakeTmdb();
    jf = await fakeJellyfin();
    t = await startApp({ tmdb: { fetch: tm.fetch, base: BASE, imageBase: IMAGES } });
  });
  afterEach(async () => {
    await t.close();
    await jf.close();
  });
  const search = async (q: string) => (await t.api<{ value: CatalogSearch }>("GET", `/api/admin/catalog/search?q=${encodeURIComponent(q)}`)).body.value;

  test("with no key, or with library only: an empty catalog, and TMDB isn't asked", async () => {
    assert.deepEqual(await search("far"), { catalog: [] });
    await t.api("PUT", "/api/admin/catalog", { key: V3_KEY, scope: "library" });
    const asked = tm.requests.length;
    assert.deepEqual(await search("far"), { catalog: [] });
    assert.equal(tm.requests.length, asked);
  });

  test("results: year, runtime, a signed poster path, and where to watch in the settings' country", async () => {
    await t.api("PUT", "/api/admin/catalog", { key: V3_KEY });
    const r = await search("far");
    assert.deepEqual(r.catalog.map((m) => [m.tmdbId, m.title, m.year, m.runtimeSec]), [
      [101, "Far Away Film", 1999, 6000],
      [103, "Far Side", 2005, 5700],
    ]);
    const far = r.catalog[0]!;
    assert.match(far.poster ?? "", /^\/api\/poster\/tmdb%3A%2Ffar\.jpg\?w=300&s=[0-9a-f]+$/);
    assert.equal(r.catalog[1]!.poster, undefined, "no poster, none made up");
    assert.deepEqual(far.watch, { region: "US", stream: ["Netflix"], free: ["Pluto TV", "Tubi"], rent: ["Apple TV"], buy: ["Apple TV", "Google Play"] });
    assert.equal(watchLine(far.watch), "Streaming on Netflix · Free on Pluto TV, Tubi · Rent on Apple TV");
    assert.deepEqual(r.catalog[1]!.watch, { region: "US", stream: [], free: [], rent: [], buy: [] });
    assert.equal(watchLine(r.catalog[1]!.watch), "Not streaming in US right now");
    assert.ok(!JSON.stringify(r).includes(V3_KEY) && !JSON.stringify(r).includes("tmdb.test"), "no key and no TMDB address");
    assert.equal((await search("adult")).catalog.length, 0, "adult titles are left out");
  });

  test("another country: other lists, and the cache doesn't keep the old ones", async () => {
    await t.api("PUT", "/api/admin/catalog", { key: V3_KEY });
    assert.deepEqual((await search("far away")).catalog[0]!.watch!.stream, ["Netflix"]);
    await t.api("PUT", "/api/admin/catalog", { region: "CA" });
    const ca = (await search("far away")).catalog[0]!.watch!;
    assert.deepEqual(ca, { region: "CA", stream: ["Crave"], free: [], rent: [], buy: [] });
    await t.api("PUT", "/api/admin/catalog", { region: "GB" });
    const gb = await search("far");
    assert.deepEqual(gb.catalog.map((m) => watchLine(m.watch)), ["Not streaming in GB right now", "Streaming on BBC iPlayer"]);
  });

  test("a movie the library has is hidden (same title and year); another year isn't", async () => {
    await connect(t, jf);
    await t.api("PUT", "/api/admin/catalog", { key: V3_KEY });
    const r = await search("plain");
    assert.deepEqual(r.catalog.map((m) => [m.tmdbId, m.year]), [[104, 1950]]);
  });

  test("a TMDB error is a problem, not a failed request; a later search clears it", async () => {
    await t.api("PUT", "/api/admin/catalog", { key: V3_KEY });
    tm.failWith = 500;
    const res = await t.api<{ value: CatalogSearch }>("GET", "/api/admin/catalog/search?q=far");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.value, { catalog: [], problem: "TMDB answered 500." });
    assert.equal((await t.api<StaffState>("GET", "/api/admin/state")).body.catalog.problem, "TMDB answered 500.");
    tm.failWith = null;
    assert.equal((await search("far")).catalog.length, 2);
    assert.equal((await t.api<StaffState>("GET", "/api/admin/state")).body.catalog.problem, undefined);
  });
});

describe("catalog movies in the vote, sets and tonight's list", () => {
  let tm: FakeTmdb;
  let t: TestApp;
  let jf: FakeJellyfin;
  beforeEach(async () => {
    tm = fakeTmdb();
    jf = await fakeJellyfin();
    t = await startApp({ tmdb: { fetch: tm.fetch, base: BASE, imageBase: IMAGES } });
  });
  afterEach(async () => {
    await t.close();
    await jf.close();
  });
  const state = async () => (await t.api<StaffState>("GET", "/api/admin/state")).body;
  const addOption = (body: unknown) => t.api<{ value: VoteStaff; error?: string }>("POST", "/api/admin/vote/options", body);
  const noSecrets = (text: string) => {
    assert.ok(!text.includes("api_key") && !text.includes("themoviedb.org") && !text.includes("http") && !text.includes(V3_KEY) && !text.includes("tmdb.test"), "no link, key or address");
  };

  test("with no key, a tmdbId is refused", async () => {
    assert.equal((await addOption({ tmdbId: 101 })).status, 400);
    assert.equal((await t.api("POST", "/api/admin/tonight", { tmdbId: 101 })).status, 400);
    assert.equal((await t.api("POST", "/api/admin/sets", { name: "A", items: [{ tmdbId: 101 }] })).status, 400);
    await t.api("PUT", "/api/admin/catalog", { key: V3_KEY });
    assert.equal((await addOption({ tmdbId: "nope" })).status, 400);
    assert.equal((await addOption({ tmdbId: 999 })).status, 404);
    assert.equal((await state()).vote.options.length, 0);
  });

  test("a vote option: manual, with where to watch; guests see the names and no link or key", async () => {
    await t.api("PUT", "/api/admin/catalog", { key: V3_KEY });
    const r = await addOption({ tmdbId: 101 });
    assert.equal(r.status, 200);
    const o = r.body.value.options[0]!;
    assert.deepEqual([o.title, o.manual, o.year, o.runtimeSec], ["Far Away Film", true, 1999, 6000]);
    assert.match(o.poster ?? "", /^\/api\/poster\/tmdb%3A/);
    assert.deepEqual(o.watch!.stream, ["Netflix"]);
    await addOption({ title: "Typed One" });
    await t.api("POST", "/api/admin/vote/open", { closes: "manual" });
    const text = await (await fetch(`${t.url}/api/public/state`)).text();
    noSecrets(text);
    const pub = JSON.parse(text) as PublicState;
    assert.deepEqual(pub.vote!.options[0]!.watch, o.watch);
    assert.equal(watchLine(pub.vote!.options[0]!.watch), "Streaming on Netflix · Free on Pluto TV, Tubi · Rent on Apple TV");
    noSecrets(await (await fetch(`${t.url}/api/public/board`)).text());
  });

  test("a set mixing the library, the catalog and a typed name: saved with tmdbId and watch; only the library's movie plays", async () => {
    await connect(t, jf);
    await t.api("PUT", "/api/admin/catalog", { key: V3_KEY });
    const items = [{ itemId: "m2" }, { tmdbId: 101 }, { title: "Home Video" }];
    const saved = await t.api<{ value: SavedSet[] }>("POST", "/api/admin/sets", { name: "Mixed", items });
    assert.equal(saved.status, 200);
    const kept = saved.body.value[0]!.items;
    assert.deepEqual(kept.map((i) => [i.title, !!i.manual, i.tmdbId]), [["Plain Movie", false, undefined], ["Far Away Film", true, 101], ["Home Video", true, undefined]]);
    assert.deepEqual(kept[1]!.watch!.rent, ["Apple TV"]);
    assert.equal(kept[1]!.year, 1999);
    const again = new Store(t.dir);
    await again.init();
    assert.equal(again.settings.sets[0]!.items[1]!.tmdbId, 101, "kept on disk");

    await addOption({ setId: saved.body.value[0]!.id });
    await addOption({ itemId: "m1" });
    const option = (await state()).vote.options[0]!;
    assert.deepEqual([option.playableCount, option.items![1]!.tmdbId], [1, 101]);
    await t.api("POST", "/api/admin/vote/open", { displayId: "atv", closes: "manual" });
    noSecrets(await (await fetch(`${t.url}/api/public/state`)).text());
    await fetch(`${t.url}/api/public/vote`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ voter: VOTER, itemId: option.itemId }) });
    await t.api("POST", "/api/admin/vote/close");
    assert.equal(t.tvs.plays.length, 0, "nothing starts until staff press play");
    assert.match((await state()).vote.note ?? "", /won't play: Far Away Film, Home Video\./);
    assert.equal((await t.api("POST", "/api/admin/vote/play")).status, 200);
    assert.deepEqual(t.tvs.plays.map((p) => p.args.title), ["Plain Movie"]);
  });

  test("tonight's list: title, year, poster and where to watch", async () => {
    await t.api("PUT", "/api/admin/catalog", { key: V3_KEY });
    const r = await t.api<{ value: TonightEntry[] }>("POST", "/api/admin/tonight", { tmdbId: 101, when: "9 pm" });
    assert.equal(r.status, 200);
    const e = r.body.value[0]!;
    assert.deepEqual([e.title, e.year, e.when], ["Far Away Film", 1999, "9 pm"]);
    assert.match(e.poster ?? "", /^\/api\/poster\/tmdb%3A%2Ffar\.jpg\?/);
    assert.deepEqual(e.watch!.stream, ["Netflix"]);
    const text = await (await fetch(`${t.url}/api/public/state`)).text();
    noSecrets(text);
    assert.deepEqual((JSON.parse(text) as PublicState).tonight[0]!.watch, e.watch);
  });

  test("a catalog poster comes through the app; a bad signature or no key gets nothing", async () => {
    await t.api("PUT", "/api/admin/catalog", { key: V3_KEY });
    await t.api("POST", "/api/admin/tonight", { tmdbId: 101 });
    const poster = (await state()).tonight[0]!.poster!;
    const ok = await fetch(t.url + poster);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("content-type"), "image/jpeg");
    assert.deepEqual(Buffer.from(await ok.arrayBuffer()), IMAGE);
    assert.equal(tm.requests.at(-1)!.path, "/t/p/w342/far.jpg");
    assert.equal(tm.requests.at(-1)!.query.get("api_key"), null, "images need no key");
    assert.equal((await fetch(t.url + poster.replace(/s=[0-9a-f]+/, "s=000000000000000000000000"))).status, 404);
    assert.equal((await fetch(t.url + poster.replace("far.jpg", "other.jpg"))).status, 404);
    // Signed, but the key is gone: TMDB isn't asked.
    await t.api("DELETE", "/api/admin/catalog/key");
    const asked = tm.requests.length;
    assert.equal((await fetch(t.url + posterPath(t.app.store.secrets.posterKey, "tmdb:/far.jpg", 480))).status, 404);
    assert.equal(tm.requests.length, asked);
  });
});

describe("where-to-watch words and matching", () => {
  const w = (o: Partial<WatchInfo>): WatchInfo => ({ region: "US", stream: [], free: [], rent: [], buy: [], ...o });

  test("watchLine", () => {
    assert.equal(watchLine(undefined), undefined);
    assert.equal(watchLine(w({})), "Not streaming in US right now");
    assert.equal(watchLine(w({ stream: ["Netflix", "Max"], rent: ["Apple TV"] })), "Streaming on Netflix, Max · Rent on Apple TV");
    assert.equal(watchLine(w({ buy: ["Vudu"] })), "Buy on Vudu", "buy only when there's nothing to rent");
    assert.equal(watchLine(w({ rent: ["A"], buy: ["B"] })), "Rent on A");
    assert.equal(watchLine(w({ stream: ["A", "B", "C", "D", "E"] })), "Streaming on A, B, C +2");
    assert.equal(watchLine(w({ stream: ["A", "B", "C"] }), 2), "Streaming on A, B +1");
  });

  test("cleanWatch", () => {
    assert.equal(cleanWatch(null), undefined);
    assert.equal(cleanWatch("US"), undefined);
    assert.equal(cleanWatch({ stream: ["A"] }), undefined, "no country, no lists");
    assert.equal(cleanWatch({ region: "us", stream: [] }), undefined);
    assert.deepEqual(cleanWatch({ region: "US", stream: [" Netflix ", 4, "", null], rent: "Apple TV", extra: "x" }), { region: "US", stream: ["Netflix"], free: [], rent: [], buy: [] });
    assert.equal(cleanWatch({ region: "US", buy: Array.from({ length: 30 }, (_, i) => `S${i}`) })!.buy.length, 20);
  });

  test("sameMovie", () => {
    assert.ok(sameMovie({ title: "Plain Movie", year: 2010 }, { title: "plain movie", year: 2010 }));
    assert.ok(sameMovie({ title: "Spider-Man: No Way Home", year: 2021 }, { title: "Spider Man No Way Home", year: 2022 }), "punctuation and a year either side");
    assert.ok(sameMovie({ title: "Alien" }, { title: "Alien", year: 1979 }), "no year: the title decides");
    assert.ok(!sameMovie({ title: "Plain Movie", year: 2010 }, { title: "Plain Movie", year: 1950 }));
    assert.ok(!sameMovie({ title: "Alien" }, { title: "Aliens" }));
  });

  test("redact hides a TMDB key in a query and a read token in a header", () => {
    const line = redact(`GET https://api.themoviedb.org/3/search/movie?query=far&api_key=${V3_KEY}&page=1 authorization: Bearer ${V4_KEY}`);
    assert.ok(!line.includes(V3_KEY) && !line.includes(V4_KEY), line);
    assert.match(line, /query=far&api_key=\[redacted\]&page=1/);
    assert.ok(!redact(`{"headers":{"authorization":"Bearer ${V4_KEY}"}}`).includes(V4_KEY));
  });
});
