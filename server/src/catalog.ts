// The movie catalog beyond the venue's library: TMDB (themoviedb.org). Search by title, and
// where each movie can be played in one country (TMDB's watch providers, from JustWatch).
//
// The key belongs to whoever runs the box: TMDB's free key is for personal use, and a business
// needs TMDB's commercial terms. It lives only in secrets.json (DATA_DIR): never in the repo,
// a log or a page. Both kinds of key work: a v3 "API key" (sent as api_key, which redact()
// hides) or a v4 "read access token" (a long eyJ… string, sent as a Bearer header).

import type { CatalogMovie, WatchInfo } from "@movies/shared";

export const TMDB_API = "https://api.themoviedb.org/3";
export const TMDB_IMAGES = "https://image.tmdb.org/t/p";

export class CatalogError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

export interface CatalogDeps {
  key: () => string | null;
  region: () => string;
  /** A signed path on this app for a TMDB image path ("/abc.jpg"). */
  posterPath: (file: string) => string;
  /** Tests: a fake TMDB. */
  fetch?: typeof fetch;
  base?: string;
  imageBase?: string;
  now?: () => number;
}

interface TmdbMovie {
  id?: number;
  title?: string;
  release_date?: string;
  runtime?: number;
  overview?: string;
  poster_path?: string | null;
  adult?: boolean;
  "watch/providers"?: { results?: Record<string, TmdbRegion> };
}
interface TmdbRegion {
  flatrate?: { provider_name?: string }[];
  free?: { provider_name?: string }[];
  ads?: { provider_name?: string }[];
  rent?: { provider_name?: string }[];
  buy?: { provider_name?: string }[];
}

const DETAILS_TTL_MS = 6 * 3600_000;
const SEARCH_RESULTS = 10;

export class TmdbCatalog {
  private readonly cache = new Map<number, { at: number; m: TmdbMovie }>();
  private readonly f: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly d: CatalogDeps) {
    this.f = d.fetch ?? fetch;
    this.now = d.now ?? Date.now;
  }

  get configured(): boolean {
    return !!this.d.key();
  }

  /** Forget cached details (the key or the country changed). */
  clear(): void {
    this.cache.clear();
  }

  private async get<T>(path: string, query: Record<string, string> = {}, key = this.d.key()): Promise<T> {
    if (!key) throw new CatalogError("Add a TMDB key in settings first.", 409);
    const u = new URL((this.d.base ?? TMDB_API) + path);
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
    const bearer = key.startsWith("eyJ");
    if (!bearer) u.searchParams.set("api_key", key);
    let r: Response;
    try {
      r = await this.f(u, { headers: { accept: "application/json", ...(bearer ? { authorization: `Bearer ${key}` } : {}) }, signal: AbortSignal.timeout(8000) });
    } catch {
      throw new CatalogError("TMDB didn't answer. Try again in a moment.");
    }
    if (r.status === 401) throw new CatalogError("TMDB refused the key: check it in settings.", 502);
    if (r.status === 404) throw new CatalogError("TMDB doesn't know that movie.", 404);
    if (r.status === 429) throw new CatalogError("TMDB says slow down: try again in a few seconds.", 503);
    if (!r.ok) throw new CatalogError(`TMDB answered ${r.status}.`);
    return (await r.json()) as T;
  }

  /** Checks a key before it's saved: TMDB answers 401 to a bad one. */
  async test(key: string): Promise<void> {
    try {
      await this.get("/configuration", {}, key);
    } catch (err) {
      // A refused key is the request's fault (400), not a TMDB outage (502).
      if (err instanceof CatalogError && /refused the key/.test(err.message)) throw new CatalogError("TMDB refused that key: check it and try again.", 400);
      throw err;
    }
  }

  private async details(id: number): Promise<TmdbMovie> {
    const hit = this.cache.get(id);
    if (hit && this.now() - hit.at < DETAILS_TTL_MS) return hit.m;
    const m = await this.get<TmdbMovie>(`/movie/${id}`, { append_to_response: "watch/providers", language: "en-US" });
    if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(id, { at: this.now(), m });
    return m;
  }

  private watch(m: TmdbMovie): WatchInfo | undefined {
    const all = m["watch/providers"]?.results;
    if (!all) return undefined;
    const region = this.d.region();
    const r = all[region] ?? {};
    const names = (...lists: ({ provider_name?: string }[] | undefined)[]) => [...new Set(lists.flatMap((l) => l ?? []).map((p) => p.provider_name?.trim() ?? "").filter(Boolean))];
    return { region, stream: names(r.flatrate), free: names(r.free, r.ads), rent: names(r.rent), buy: names(r.buy) };
  }

  private card(m: TmdbMovie): CatalogMovie {
    const year = Number(m.release_date?.slice(0, 4));
    const watch = this.watch(m);
    return {
      tmdbId: m.id!,
      title: (m.title ?? "").slice(0, 120),
      ...(year ? { year } : {}),
      ...(m.runtime ? { runtimeSec: m.runtime * 60 } : {}),
      ...(m.overview ? { overview: m.overview.slice(0, 600) } : {}),
      ...(m.poster_path && /^\/[\w.-]+$/.test(m.poster_path) ? { poster: this.d.posterPath(m.poster_path) } : {}),
      ...(watch ? { watch } : {}),
    };
  }

  /** Movies by title, with their runtime and where they can be played. */
  async search(q: string): Promise<CatalogMovie[]> {
    if (!q.trim()) return [];
    const r = await this.get<{ results?: TmdbMovie[] }>("/search/movie", { query: q, include_adult: "false", language: "en-US", page: "1" });
    const hits = (r.results ?? []).filter((m) => typeof m.id === "number" && m.title && !m.adult).slice(0, SEARCH_RESULTS);
    const full = await Promise.all(hits.map((m) => this.details(m.id!).catch(() => m)));
    return full.map((m) => this.card(m));
  }

  async movie(id: number): Promise<CatalogMovie> {
    if (!Number.isInteger(id) || id <= 0) throw new CatalogError("That isn't a TMDB movie.", 400);
    return this.card(await this.details(id));
  }

  /** A poster image (w = 200, 300 or 480 → TMDB's w185, w342, w500). */
  async poster(file: string, w: number): Promise<{ contentType: string; body: Buffer } | null> {
    if (!/^\/[\w.-]+$/.test(file)) return null;
    const size = w <= 200 ? "w185" : w <= 300 ? "w342" : "w500";
    try {
      const r = await this.f(`${this.d.imageBase ?? TMDB_IMAGES}/${size}${file}`, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) return null;
      return { contentType: r.headers.get("content-type") ?? "image/jpeg", body: Buffer.from(await r.arrayBuffer()) };
    } catch {
      return null;
    }
  }
}

/** Two titles are the same movie for hiding a catalog hit the library already has. */
export const sameMovie = (a: { title: string; year?: number }, b: { title: string; year?: number }): boolean => {
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return norm(a.title) === norm(b.title) && (!a.year || !b.year || Math.abs(a.year - b.year) <= 1);
};
