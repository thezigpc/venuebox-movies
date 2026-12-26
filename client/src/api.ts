// HTTP helpers. The client is always served by the server (Vite proxies in dev). It never talks
// to the media server: posters and everything else come through this app.

import { bgUrl } from "@bargames/sdk/client";
import type { AdminState, Card, CatalogSearch, CatalogStatus, ItemDetail, Library, NowPlaying, Page, PublicState, Quality, SavedSet, ServerStatus, StaffState, TestResult, TonightEntry, TrackChoice, TvBoard, VoteCloses, VoteStaff, QueueView } from "@movies/shared";

const TOKEN_KEY = "movies.adminToken";

export function getToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setToken(token: string): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage blocked: signed in until reload */
  }
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(bgUrl(path), { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store" });
  } catch {
    throw new ApiError("Can't reach the app. Check the connection and try again.", 0);
  }
  const json = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) throw new ApiError(json?.error ?? `The app answered ${res.status}.`, res.status);
  return json as T;
}

const v = <T>(p: Promise<{ value: T }>) => p.then((r) => r.value);

export interface AuthStatus {
  setupNeeded: boolean;
  configured: boolean;
  broken: boolean;
  authenticated: boolean;
  minPasswordLength: number;
  venueLogin?: boolean;
  setupAllowed?: boolean;
}

export type ItemWithFit = ItemDetail & { fit: Record<string, { direct: boolean; reasons: string[] }> };
export type ControlAction = "pause" | "resume" | "stop" | "forward" | "back" | "next";
/** A set's movies as the server takes them: from the media server, the movie catalog (TMDB), or typed in. */
export type SetItemRef = { itemId: string } | { tmdbId: number } | { title: string };

export const api = {
  status: () => request<AuthStatus>("GET", "/api/admin/status"),
  setup: (password: string) => request<{ token: string }>("POST", "/api/admin/setup", { password }),
  login: (password: string) => request<{ token: string }>("POST", "/api/admin/login", { password }),
  logout: () => request("POST", "/api/admin/logout", {}),
  state: () => request<AdminState>("GET", "/api/admin/state"),
  staffState: () => request<StaffState>("GET", "/api/admin/state"),

  libraries: () => v(request<{ value: Library[] }>("GET", "/api/admin/libraries")),
  browse: (library: string, page: number) => v(request<{ value: Page<Card> }>("GET", `/api/admin/browse?library=${encodeURIComponent(library)}&page=${page}`)),
  search: (q: string) => v(request<{ value: Card[] }>("GET", `/api/admin/search?q=${encodeURIComponent(q)}`)),
  item: (id: string) => v(request<{ value: ItemWithFit }>("GET", `/api/admin/items/${encodeURIComponent(id)}`)),
  play: (displayId: string, itemId: string, resume: boolean, tracks: TrackChoice = {}, quality: Quality = "auto") =>
    v(request<{ value: { title?: string; pending?: true; method?: "direct" | "transcode"; reasons?: string[] } }>("POST", "/api/admin/play", { displayId, itemId, resume, ...tracks, quality })),
  quality: (displayId: string, quality: Quality) => request<{ value: NowPlaying | null }>("POST", `/api/admin/tvs/${encodeURIComponent(displayId)}/quality`, { quality }),
  tracks: (displayId: string, choice: TrackChoice) => request<{ value: NowPlaying | null; inPlace: boolean }>("POST", `/api/admin/tvs/${encodeURIComponent(displayId)}/tracks`, choice),
  control: (displayId: string, action: ControlAction) => request("POST", `/api/admin/tvs/${encodeURIComponent(displayId)}/control`, { action }),

  seek: (displayId: string, seconds: number) => request("POST", `/api/admin/tvs/${encodeURIComponent(displayId)}/control`, { action: "seek", seconds }),
  resume: () => v(request<{ value: Card[] }>("GET", "/api/admin/resume")),
  // A TV's queue (skip to the next: control "next").
  queue: (displayId: string) => v(request<{ value: QueueView }>("GET", `/api/admin/tvs/${encodeURIComponent(displayId)}/queue`)),
  queueAdd: (displayId: string, itemId: string, tracks: TrackChoice = {}) => v(request<{ value: { title: string; added: number; playing: boolean } }>("POST", `/api/admin/tvs/${encodeURIComponent(displayId)}/queue`, { itemId, ...tracks })),
  queueRemove: (displayId: string, at: number, id: string) => v(request<{ value: QueueView }>("DELETE", `/api/admin/tvs/${encodeURIComponent(displayId)}/queue/${at}?id=${encodeURIComponent(id)}`)),
  queueStart: (displayId: string) => v(request<{ value: { title?: string; pending?: true } }>("POST", `/api/admin/tvs/${encodeURIComponent(displayId)}/queue/start`, {})),
  queueTonight: (displayId: string, ids?: string[]) => v(request<{ value: { added: number; already: string[] } }>("POST", `/api/admin/tvs/${encodeURIComponent(displayId)}/queue/tonight`, ids ? { ids } : {})),
  queuePlayNext: (displayId: string, at: number, id: string) => v(request<{ value: QueueView }>("POST", `/api/admin/tvs/${encodeURIComponent(displayId)}/queue/${at}/next`, { id })),

  // The guest page (no sign-in).
  board: () => request<TvBoard>("GET", "/api/public/board"),
  publicState: (voter: string) => request<PublicState>("GET", `/api/public/state?voter=${encodeURIComponent(voter)}`),
  publicVote: (voter: string, itemId: string) => v(request<{ value: PublicState }>("POST", "/api/public/vote", { voter, itemId })),

  // The guest vote and tonight's list (staff).
  voteAdd: (o: { itemId: string } | { tmdbId: number } | { title: string } | { set: { name: string; items: SetItemRef[] } } | { setId: string }) => v(request<{ value: VoteStaff }>("POST", "/api/admin/vote/options", o)),
  voteRemove: (itemId: string) => v(request<{ value: VoteStaff }>("DELETE", `/api/admin/vote/options/${encodeURIComponent(itemId)}`)),
  voteOpen: (o: { displayId?: string; closes: VoteCloses; minutes?: number; autoPlay: boolean }) => v(request<{ value: VoteStaff }>("POST", "/api/admin/vote/open", o)),
  voteClose: () => v(request<{ value: VoteStaff }>("POST", "/api/admin/vote/close", {})),
  votePlay: () => v(request<{ value: VoteStaff }>("POST", "/api/admin/vote/play", {})),
  voteClear: () => v(request<{ value: VoteStaff }>("DELETE", "/api/admin/vote")),
  setSave: (name: string, items: SetItemRef[]) => v(request<{ value: SavedSet[] }>("POST", "/api/admin/sets", { name, items })),
  setRemove: (id: string) => v(request<{ value: SavedSet[] }>("DELETE", `/api/admin/sets/${encodeURIComponent(id)}`)),
  tonightAdd: (o: { title: string } | { itemId: string } | { tmdbId: number }, when: string) => v(request<{ value: TonightEntry[] }>("POST", "/api/admin/tonight", { ...o, when })),
  tonightSet: (id: string, patch: Partial<TonightEntry>) => v(request<{ value: TonightEntry[] }>("PUT", `/api/admin/tonight/${encodeURIComponent(id)}`, patch)),
  tonightRemove: (id: string) => v(request<{ value: TonightEntry[] }>("DELETE", `/api/admin/tonight/${encodeURIComponent(id)}`)),

  setServer: (url: string) => v(request<{ value: { notes: string[]; test: TestResult; server: ServerStatus } }>("PUT", "/api/admin/server", { url })),
  testServer: () => v(request<{ value: { test: TestResult; server: ServerStatus } }>("POST", "/api/admin/server/test", {})),
  trust: (fingerprint: string) => v(request<{ value: { test: TestResult; server: ServerStatus } }>("POST", "/api/admin/server/trust", { fingerprint })),
  untrust: () => request("DELETE", "/api/admin/server/trust"),
  signIn: (username: string, password: string) => v(request<{ value: { server: ServerStatus } }>("POST", "/api/admin/server/signin", { username, password })),
  signOut: () => request("POST", "/api/admin/server/signout", {}),
  saveTv: (id: string, patch: Record<string, unknown>) => request("PUT", `/api/admin/tvs/${encodeURIComponent(id)}`, patch),
  saveSettings: (patch: Record<string, unknown>) => request("PUT", "/api/admin/settings", patch),

  // The movie catalog (TMDB): search beyond the library. The key goes in, never comes back.
  catalogSearch: (q: string) => v(request<{ value: CatalogSearch }>("GET", `/api/admin/catalog/search?q=${encodeURIComponent(q)}`)),
  catalogSave: (o: { key?: string; scope?: "library" | "both"; region?: string }) => v(request<{ value: CatalogStatus }>("PUT", "/api/admin/catalog", o)),
  catalogRemoveKey: () => v(request<{ value: CatalogStatus }>("DELETE", "/api/admin/catalog/key")),
};

/** A poster path from the server, with the app's path prefix. */
export const img = (p?: string) => (p ? bgUrl(p) : undefined);
