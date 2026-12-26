// What each TV is playing. One session per box TV: the queue (one movie, a series from the next
// episode, a collection), the current stream's play session, and the TV's state as the TV
// reports it (polled through the box). Reports start, progress and stop to the media server
// so its "now playing" and resume points stay right. Emits video_started / video_stopped,
// with the TV's name and the title only: never a link.

import { audioTrackId, effectiveProfile, profileFor, subtitleTrackId, trackIndexOf, type ItemDetail, type NowPlaying, type Quality, type QueueItem, type QueueView, type TrackChoice, type Tracks, type TvInfo, type TvProfile, type TvProfileId, type TvState } from "@movies/shared";
import type { WarmResult } from "./warm.js";
import { log } from "./log.js";
import type { MediaSource, PlaySession, Playback } from "./sources/types.js";
import { SourceError } from "./sources/types.js";
import type { Store } from "./store.js";
import type { VideoAction, VideoOut, VideoRemote, VideoTv } from "./video.js";
import { canSeek, problemWords, reasonWords } from "./video.js";

export { canSeek };

export class PlayError extends Error {
  constructor(
    message: string,
    readonly status = 409,
  ) {
    super(message);
  }
}

interface Current {
  itemId: string;
  title: string;
  subtitle?: string;
  poster?: string;
  durationSec?: number;
  session: PlaySession;
  state: TvState;
  position: number;
  startedAt: number;
  /** The TV said playing or paused at least once. */
  seen: boolean;
  lastReportAt: number;
  lastReported: string;
  tracks?: Tracks;
  audioIndex?: number;
  /** The subtitle on: burned in, or shown by a player that switches tracks itself. */
  subtitleIndex: number | null;
  /** The subtitle burned into the picture (only a new stream takes it away). */
  burned: number | null;
  /** The TV's player switches tracks itself (SDK 0.19.0). */
  native: boolean;
  /** The file is above 1080p and this TV is sent it that way. */
  big: boolean;
  /** The picture is shrunk to this height. */
  shrunkTo?: number;
  /** The TV reported a place in the movie at least once. */
  gotPosition: boolean;
  /** When the place in the movie last moved (the start, until it does). */
  movedAt: number;
  /** Reports to the media server that failed in a row (the log says so once, then now and then). */
  reportFails: number;
  /** The last audio and subtitle the TV reported, to spot changes made on the TV. */
  seenAudio?: string;
  seenSubtitle?: string | null;
}

/**
 * The tracks staff chose. On the item they were chosen for, the exact tracks; on the next ones
 * in a queue (a series, a collection), the same languages when the file has them.
 */
interface TrackPrefs extends TrackChoice {
  itemId: string;
  /** Another audio language than the default's (absent: each file's default). */
  audioLang?: string;
  /** Subtitles in this language (absent: none). */
  subtitleLang?: string;
}

/** What to ask for on this item, from the staff's choice. */
export function tracksFor(prefs: TrackPrefs | undefined, item: Pick<ItemDetail, "id" | "tracks">): TrackChoice {
  if (!prefs) return {};
  if (prefs.itemId === item.id) return { ...(prefs.audioIndex != null ? { audioIndex: prefs.audioIndex } : {}), subtitleIndex: prefs.subtitleIndex ?? null };
  const t = item.tracks;
  const out: TrackChoice = { subtitleIndex: null };
  if (!t) return out;
  if (prefs.audioLang) {
    const def = t.audio.find((a) => a.index === t.defaultAudio);
    if (def?.language !== prefs.audioLang) {
      const a = t.audio.find((x) => x.language === prefs.audioLang && !/commentary/i.test(x.label)) ?? t.audio.find((x) => x.language === prefs.audioLang);
      if (a) out.audioIndex = a.index;
    }
  }
  if (prefs.subtitleLang) {
    const s = t.subtitles.find((x) => x.language === prefs.subtitleLang && !x.forced) ?? t.subtitles.find((x) => x.language === prefs.subtitleLang);
    if (s) out.subtitleIndex = s.index;
  }
  return out;
}

function prefsFrom(item: Pick<ItemDetail, "id" | "tracks">, choice: TrackChoice): TrackPrefs {
  const t = item.tracks;
  const audio = choice.audioIndex != null && choice.audioIndex !== t?.defaultAudio ? t?.audio.find((a) => a.index === choice.audioIndex) : undefined;
  const sub = choice.subtitleIndex != null ? t?.subtitles.find((s) => s.index === choice.subtitleIndex) : undefined;
  return {
    itemId: item.id,
    ...(choice.audioIndex != null ? { audioIndex: choice.audioIndex } : {}),
    subtitleIndex: choice.subtitleIndex ?? null,
    ...(audio?.language ? { audioLang: audio.language } : {}),
    ...(sub?.language ? { subtitleLang: sub.language } : {}),
  };
}

interface Session {
  displayId: string;
  tvName: string;
  /** What staff picked (a movie, a series, a collection): the box's status itemId. */
  originId: string;
  label: string;
  queue: string[];
  index: number;
  /** Staff added to the queue: it's no longer only the series or set it started with. */
  added?: boolean;
  current: Current | null;
  /** Audio and subtitles staff chose (absent: the defaults, no subtitles). */
  prefs?: TrackPrefs;
  /** Staff's choice before the queue's first item was looked up. */
  firstChoice?: TrackChoice;
  /** Staff's audio and subtitles for a movie they put in the queue (by its id), used when it starts. */
  choices?: Map<string, TrackChoice>;
  /** The picture quality staff asked for (absent: auto). */
  quality?: Quality;
  /** Auto fell back to 1080p for this item (the server was too slow, or the TV refused 4K). */
  cap1080?: string;
  /** Starting or switching a stream: the poller leaves it alone (it has no current yet). */
  busy?: boolean;
  /** What is being started while busy with nothing current: shown as "starting". */
  pending?: { itemId: string; title: string; poster?: string };
  /** Shown for a while after something went wrong. */
  message?: string;
  messageUntil?: number;
}

export interface PlayerOptions {
  source: () => MediaSource;
  video: VideoOut;
  store: Store;
  emit: (type: "video_started" | "video_stopped", data: Record<string, unknown>) => void;
  now?: () => number;
  pollMs?: number;
  progressMs?: number;
  /** A TV that hasn't started playing after this long is an error. */
  startTimeoutMs?: number;
  /** A TV's movie (or its whole queue) ended by itself: not stopped, not an error. */
  onFinished?: (displayId: string) => Promise<void> | void;
  /** Fetches the start of the server's HLS before the TV does, and times it (warm.ts). */
  warm?: (url: string, startAt?: number, deadline?: number) => Promise<WarmResult>;
  /** A TV in "playing" with no place in the movie after this long hasn't got a picture. */
  noPictureMs?: number;
}

/**
 * How long getting a stream ready may take in all. The box's gateway gives a request 60 s:
 * staff must have an answer in words before that.
 */
const READY_BUDGET_MS = 48_000;
/**
 * A second try when the server couldn't get a stream ready: a cold start (the Roku test's first
 * try took the whole wait, the second was ready in 5 s). Staff are answered within a few seconds
 * anyway (`soon()` in app.ts), so this wait comes on top.
 */
const RETRY_BUDGET_MS = 40_000;

/** Items a TV's queue may hold from the one playing on. */
const MAX_QUEUE = 200;

/**
 * A video left on. The box (0.34.0) stops a TV whose video made no progress for 2 hours, or
 * 5 hours for a TV that never says where it is. We let go a little later by the same rule, so
 * a session also ends on an older box, or when the box's stop never shows in the status.
 */
const IDLE_MS = 2 * 3600_000 + 10 * 60_000;
const IDLE_NO_PLACE_MS = 5 * 3600_000 + 10 * 60_000;
/** A "stopped" this long after the picture last moved isn't a movie ending: nothing follows it. */
const STALE_END_MS = 10 * 60_000;

/** Below this many seconds of video per second, a conversion can't be trusted to keep up. */
const MIN_SPEED = 1.5;

/** The TV's profile with the picture held to a height (the server shrinks anything bigger). */
export function shrink(p: TvProfile, height: 1080 | 720): TvProfile {
  if (p.maxHeight <= height) return p;
  return { ...p, maxHeight: height, maxWidth: height === 1080 ? 1920 : 1280, maxBitrate: Math.min(p.maxBitrate, height === 1080 ? 40_000_000 : 8_000_000) };
}

export interface PlayOptions extends TrackChoice {
  /** The picture quality (default auto). It stays for the rest of a series or collection. */
  quality?: Quality;
  /** Start from the server's resume point (part-watched). Default true. */
  resume?: boolean;
}

export class Player {
  private sessions = new Map<string, Session>();
  /**
   * TVs that have told us where they are in a movie at least once. Only those are trusted
   * when they say "playing" with no place: some players (an Apple TV over AirPlay, perhaps)
   * may never say, even when the picture is fine.
   */
  private reportsPosition = new Set<string>();
  private tvCache: VideoTv[] = [];
  private tvCacheAt = 0;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private readonly now: () => number;

  constructor(private readonly o: PlayerOptions) {
    this.now = o.now ?? Date.now;
  }

  start(): void {
    if (this.timer) return;
    // About every 2 s: the TV's own remote is read from its status (SDK 0.19.0).
    this.timer = setInterval(() => void this.tick(), this.o.pollMs ?? 2000);
    this.timer.unref();
  }

  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    // Leave the TVs playing; tell the server where each one was so resume points are right.
    for (const s of this.sessions.values()) if (s.current) await this.report("stop", s.current).catch(() => undefined);
  }

  // ---------------------------------------------------------------- TVs

  async tvs(force = false): Promise<VideoTv[]> {
    if (!force && this.now() - this.tvCacheAt < 15_000) return this.tvCache;
    try {
      this.tvCache = await this.o.video.tvs();
      this.tvCacheAt = this.now();
    } catch (err) {
      log.warn("player", "couldn't read the box's TVs", { err: String(err) });
    }
    return this.tvCache;
  }

  /** Cached TVs (status providers must answer at once). */
  cachedTvs(): VideoTv[] {
    return this.tvCache;
  }

  profileOf(tv: VideoTv): { id: TvProfileId; auto: boolean } {
    const set = this.o.store.tv(tv.id).profile;
    return set ? { id: set, auto: false } : { id: profileFor({ kind: tv.kind, model: tv.model, formats: tv.formats }), auto: true };
  }

  /** The profile a play asks the server for: the TV's type (or a Venuebox app's own formats) with its settings. */
  profile(tv: VideoTv): TvProfile {
    const st = this.o.store.tv(tv.id);
    return effectiveProfile(this.profileOf(tv).id, { capMbps: st.capMbps, allow4k: st.allow4k }, tv.formats, tv.kind, tv.model);
  }

  info(tv: VideoTv): TvInfo {
    const st = this.o.store.tv(tv.id);
    const p = this.profileOf(tv);
    // The TV's own maximum (no cap), for the settings page.
    const top = effectiveProfile(p.id, {}, tv.formats, tv.kind, tv.model);
    return {
      displayId: tv.id,
      name: tv.name,
      ...(tv.group ? { group: tv.group } : {}),
      kind: tv.kind,
      ...(tv.model ? { model: tv.model } : {}),
      online: tv.online,
      profile: p.id,
      profileAuto: p.auto,
      profileLabel: top.label,
      maxMbps: Math.round(top.maxBitrate / 1e6),
      maxHeight: top.maxHeight,
      capMbps: st.capMbps,
      allow4k: st.allow4k,
      canSeek: canSeek(tv),
      tracksNative: tv.formats?.tracks === true,
      now: this.nowPlaying(tv.id),
      ...(!this.live(tv.id) && this.waiting.get(tv.id)?.length ? { waiting: this.waiting.get(tv.id)!.length } : {}),
    };
  }

  nowPlaying(displayId: string): NowPlaying | null {
    const s = this.sessions.get(displayId);
    if (!s) return null;
    const c = s.current;
    if (!c) {
      if (s.busy) {
        const p = s.pending;
        return { itemId: p?.itemId ?? s.originId, title: p?.title ?? s.label, ...(p?.poster ? { poster: p.poster } : {}), state: "starting", positionSec: 0, method: "direct" };
      }
      if (s.message && (s.messageUntil ?? 0) > this.now()) return { itemId: s.originId, title: s.label, state: "error", positionSec: 0, method: "direct", message: s.message };
      return null;
    }
    const left = s.queue.length - s.index - 1;
    return {
      itemId: c.itemId,
      title: c.title,
      ...(c.subtitle ? { subtitle: c.subtitle } : {}),
      ...(c.poster ? { poster: c.poster } : {}),
      state: c.state,
      positionSec: Math.round(c.position),
      ...(c.durationSec ? { durationSec: c.durationSec } : {}),
      method: c.session.method,
      ...(left > 0 ? { upNext: s.added ? `${left} more in the queue` : `${left} more from ${s.label}`, queueLeft: left } : {}),
      ...(s.message ? { message: s.message } : {}),
      ...(c.tracks ? { tracks: c.tracks } : {}),
      ...(c.audioIndex != null ? { audioIndex: c.audioIndex } : {}),
      subtitleIndex: c.subtitleIndex,
      quality: s.quality ?? "auto",
      ...(c.shrunkTo ? { shrunkTo: c.shrunkTo } : {}),
    };
  }

  /** The box's view of a TV: linked (ready) | starting | playing | paused | error. */
  mediaState(displayId: string): "linked" | "starting" | "playing" | "paused" | "error" {
    const s = this.sessions.get(displayId);
    if (!s) return "linked";
    if (!s.current) return s.busy ? "starting" : s.message && (s.messageUntil ?? 0) > this.now() ? "error" : "linked";
    const st = s.current.state;
    return st === "playing" || st === "paused" || st === "starting" || st === "error" ? st : "linked";
  }

  originOf(displayId: string): string | undefined {
    return this.sessions.get(displayId)?.originId;
  }

  // ---------------------------------------------------------------- play

  /** Plays a movie, episode, series, season, collection or library on a TV. */
  async play(displayId: string, itemId: string, opts: PlayOptions = {}): Promise<{ title: string; method: "direct" | "transcode"; reasons: string[] }> {
    return this.begin(displayId, itemId, () => this.o.source().queue(itemId), opts);
  }

  /**
   * Plays movies staff chose, one after another in this order (a vote's winning set). label:
   * the set's name, shown as "2 more from <label>".
   */
  async playList(displayId: string, ids: string[], label: string, opts: PlayOptions = {}): Promise<{ title: string; method: "direct" | "transcode"; reasons: string[] }> {
    if (ids.length === 1) return this.play(displayId, ids[0]!, opts);
    if (!ids.length) throw new PlayError("There's nothing to play in that.");
    return this.begin(displayId, ids[0]!, async () => ({ ids: [...ids], label }), opts);
  }

  // ---------------------------------------------------------------- the queue

  /** Staff's queue for a TV with nothing on, waiting for "Start the queue". */
  private waiting = new Map<string, string[]>();

  /** Titles and posters for the queue view, looked up once per item. */
  private cards = new Map<string, Omit<QueueItem, "at" | "id">>();
  /** The tracks staff chose for movies in a waiting queue, per TV (moved to the session when it starts). */
  private waitingChoices = new Map<string, Map<string, TrackChoice>>();

  /**
   * Adds a movie (a series: its episodes from the next one up; a collection: its movies) to the
   * end of a TV's queue. A TV with nothing on plays it now: staff asked for it on that TV.
   */
  async enqueue(displayId: string, itemId: string, choice?: TrackChoice): Promise<{ title: string; added: number; playing: boolean }> {
    const s = this.live(displayId);
    // Tracks chosen on the sheet belong to that one file (a movie or an episode), not a series.
    const keep = (ids: string[], into: Map<string, TrackChoice>) => {
      if (choice && Object.keys(choice).length && ids.length === 1) into.set(ids[0]!, choice);
    };
    if (!s) {
      const tv = (await this.tvs()).find((t) => t.id === displayId) ?? (await this.tvs(true)).find((t) => t.id === displayId);
      if (!tv) throw new PlayError("The box doesn't know that TV, or it can't play videos.", 404);
      const q = await this.o.source().queue(itemId);
      const list = this.waiting.get(displayId) ?? [];
      const there = new Set(list);
      const ids = q.ids.filter((id) => !there.has(id));
      if (!q.ids.length) throw new PlayError("There's nothing to play in that.");
      if (!ids.length) throw new PlayError(`${q.label || "That"} is already in the queue.`);
      if (list.length + ids.length > MAX_QUEUE) throw new PlayError(`The queue holds up to ${MAX_QUEUE}: remove something first.`);
      this.waiting.set(displayId, [...list, ...ids]);
      if (!this.waitingChoices.has(displayId)) this.waitingChoices.set(displayId, new Map());
      keep(ids, this.waitingChoices.get(displayId)!);
      log.info("player", "added to the waiting queue", { tv: tv.name, title: q.label, items: ids.length });
      return { title: q.label, added: ids.length, playing: false };
    }
    const q = await this.o.source().queue(itemId);
    if (this.sessions.get(displayId) !== s) throw new PlayError("That TV just stopped: try again.");
    const there = new Set(s.queue.slice(s.index));
    const ids = q.ids.filter((id) => !there.has(id));
    if (!q.ids.length) throw new PlayError("There's nothing to play in that.");
    if (!ids.length) throw new PlayError(`${q.label || "That"} is already in the queue.`);
    if (s.queue.length - s.index + ids.length > MAX_QUEUE) throw new PlayError(`The queue holds up to ${MAX_QUEUE}: remove something first.`);
    s.queue.push(...ids);
    s.added = true;
    keep(ids, (s.choices ??= new Map()));
    log.info("player", "added to the queue", { tv: s.tvName, title: q.label, items: ids.length });
    return { title: q.label, added: ids.length, playing: false };
  }

  /** A TV's session while something is on it or starting (not one left only to show an error). */
  private live(displayId: string): Session | undefined {
    const s = this.sessions.get(displayId);
    return s && (s.current || s.busy) ? s : undefined;
  }

  /** What waits after the item playing on a TV (nothing on: the waiting queue), with titles (the first `limit`). */
  async queueView(displayId: string, limit = 25): Promise<QueueView> {
    const s = this.live(displayId);
    if (!s) {
      const list = this.waiting.get(displayId) ?? [];
      const picks = this.waitingChoices.get(displayId);
      const items = await Promise.all(list.slice(0, limit).map(async (id, at) => ({ at, id, ...(await this.card(id)), ...(await this.choiceWords(id, picks?.get(id))) })));
      return { label: "Queue", items, more: Math.max(0, list.length - limit), waiting: true };
    }
    const from = s.index + 1;
    const ids = s.queue.slice(from, from + limit);
    const items = await Promise.all(ids.map(async (id, i) => ({ at: from + i, id, ...(await this.card(id)), ...(await this.choiceWords(id, s.choices?.get(id))) })));
    return { label: s.added ? "Queue" : s.label, items, more: Math.max(0, s.queue.length - from - limit) };
  }

  /** A queued movie's picked tracks in words, where they differ from the file's defaults. */
  private async choiceWords(id: string, choice?: TrackChoice): Promise<{ tracks?: string }> {
    if (!choice) return {};
    try {
      const t = (await this.o.source().item(id)).tracks;
      if (!t) return {};
      const short = (label: string) => label.split(" - ")[0]!.trim();
      const a = choice.audioIndex != null && choice.audioIndex !== t.defaultAudio ? t.audio.find((x) => x.index === choice.audioIndex) : undefined;
      const sub = choice.subtitleIndex != null ? t.subtitles.find((x) => x.index === choice.subtitleIndex) : undefined;
      const words = [a ? `${short(a.label)} audio` : "", sub ? `${short(sub.label)} subtitles` : ""].filter(Boolean).join(" · ");
      return words ? { tracks: words } : {};
    } catch {
      return {};
    }
  }

  private async card(id: string): Promise<Omit<QueueItem, "at" | "id">> {
    const known = this.cards.get(id);
    if (known) return known;
    try {
      const it = await this.o.source().item(id);
      const c = { title: it.title, ...(it.subtitle ? { subtitle: it.subtitle } : {}), ...(it.poster ? { poster: it.poster } : {}), ...(it.runtimeSec ? { runtimeSec: it.runtimeSec } : {}) };
      if (this.cards.size >= 500) this.cards.clear();
      this.cards.set(id, c);
      return c;
    } catch {
      return { title: "Not found on the server" };
    }
  }

  /**
   * The list an item at `at` is in, checked against its id (the queue may have moved on): the
   * playing session's queue (first: the place after the one on) or the waiting queue (first: 0).
   */
  private queued(displayId: string, at: number, id: string): { list: string[]; first: number; s?: Session } {
    const s = this.live(displayId);
    const list = s ? s.queue : this.waiting.get(displayId);
    const first = s ? s.index + 1 : 0;
    if (!list || at < first || list[at] !== id) throw new PlayError("The queue changed: look at it again.");
    return { list, first, ...(s ? { s } : {}) };
  }

  removeQueued(displayId: string, at: number, id: string): void {
    const { list, s } = this.queued(displayId, at, id);
    list.splice(at, 1);
    log.info("player", "removed from the queue", { tv: s?.tvName ?? displayId, title: this.cards.get(id)?.title, left: list.length - (s ? s.index + 1 : 0) });
    if (!s && !list.length) this.waiting.delete(displayId), this.waitingChoices.delete(displayId);
  }

  /** Moves a queued item up to play next (after the one on, or first when it starts). */
  playNextQueued(displayId: string, at: number, id: string): void {
    const { list, first, s } = this.queued(displayId, at, id);
    list.splice(at, 1);
    list.splice(first, 0, id);
    if (s) s.added = true;
    log.info("player", "moved up in the queue", { tv: s?.tvName ?? displayId, title: this.cards.get(id)?.title });
  }

  /** Staff start the waiting queue: its first plays, the rest follow. */
  async startQueue(displayId: string): Promise<{ title: string; method: "direct" | "transcode"; reasons: string[] }> {
    if (this.live(displayId)) throw new PlayError("Something is already on that TV: what you add goes after it.");
    const list = this.waiting.get(displayId);
    if (!list?.length) throw new PlayError("The queue for that TV is empty.");
    return this.begin(displayId, list[0]!, async () => ({ ids: [...list], label: "the queue" }), { resume: true }, true);
  }

  /** Lines up nothing more: the waiting queue of every TV goes (closing time). */
  clearWaiting(): void {
    this.waiting.clear();
    this.waitingChoices.clear();
  }

  /** Staff skip to the next item in the queue. */
  async skip(displayId: string): Promise<{ title: string }> {
    const s = this.sessions.get(displayId);
    if (!s || (!s.current && !s.busy)) throw new PlayError("Nothing is playing on that TV.");
    if (s.busy) throw new PlayError("That TV is still switching: try again in a moment.");
    if (s.index + 1 >= s.queue.length) throw new PlayError("Nothing is waiting after this.");
    const tv = (await this.tvs()).find((t) => t.id === displayId) ?? (await this.tvs(true)).find((t) => t.id === displayId);
    if (!tv) throw new PlayError("The box doesn't know that TV any more.", 404);
    log.info("player", "skip to the next in the queue", { tv: s.tvName });
    try {
      const r = await this.goTo(s, tv, s.index + 1);
      return { title: r.title };
    } catch (err) {
      log.warn("player", "the next one didn't start", { tv: s.tvName, err: err instanceof Error ? err.message : String(err) });
      if (this.sessions.get(displayId) === s) await this.end(displayId, { emit: true, stopTv: true, message: "The next one didn't start." });
      throw err;
    }
  }

  /** Stops reporting the item on and starts the queue's item `to` from the beginning. */
  private async goTo(s: Session, tv: VideoTv, to: number) {
    s.busy = true;
    try {
      if (s.current) await this.report("stop", s.current);
      s.current = null;
      s.index = to;
      return await this.startCurrent(s, tv, false, { at: 0, emit: true });
    } finally {
      s.busy = false;
    }
  }

  private async begin(displayId: string, itemId: string, queue: () => Promise<{ ids: string[]; label: string }>, opts: PlayOptions, fromWaiting = false): Promise<{ title: string; method: "direct" | "transcode"; reasons: string[] }> {
    const problem = this.o.video.problem();
    if (problem) throw new PlayError(problemWords(problem));
    const tv = (await this.tvs()).find((t) => t.id === displayId) ?? (await this.tvs(true)).find((t) => t.id === displayId);
    if (!tv) throw new PlayError("The box doesn't know that TV, or it can't play videos.", 404);
    if (!tv.online) throw new PlayError(`${tv.name} is offline.`);
    const q = await queue();
    if (!q.ids.length) throw new PlayError("There's nothing to play in that.");
    // A new pick replaces whatever was on that TV.
    await this.end(displayId, { emit: false, stopTv: false });
    const choice: TrackChoice = { ...(opts.audioIndex != null ? { audioIndex: opts.audioIndex } : {}), ...(opts.subtitleIndex != null ? { subtitleIndex: opts.subtitleIndex } : {}) };
    const s: Session = { displayId, tvName: tv.name, originId: itemId, label: q.label, queue: q.ids, index: 0, current: null, ...(Object.keys(choice).length ? { firstChoice: choice } : {}), ...(opts.quality && opts.quality !== "auto" ? { quality: opts.quality } : {}) };
    // A waiting queue on this TV plays after what staff just picked (or is what they started).
    const waiting = this.waiting.get(displayId);
    const waitingChoices = this.waitingChoices.get(displayId);
    if (waitingChoices?.size) s.choices = new Map(waitingChoices);
    if (waiting?.length) {
      if (!fromWaiting) {
        const there = new Set(s.queue);
        s.queue.push(...waiting.filter((id) => !there.has(id)));
      }
      s.added = true;
    }
    this.sessions.set(displayId, s);
    s.busy = true;
    log.info("player", fromWaiting ? "starting the queue" : "starting", { tv: tv.name, title: q.label, items: s.queue.length });
    try {
      const r = await this.startCurrent(s, tv, opts.resume !== false);
      if (this.waiting.get(displayId) === waiting) this.waiting.delete(displayId), this.waitingChoices.delete(displayId);
      return r;
    } catch (err) {
      log.warn("player", "didn't start", { tv: tv.name, title: s.pending?.title ?? s.label, err: err instanceof Error ? err.message : String(err) });
      // Shown on the remote for a while (staff may have been told "starting" already).
      if (this.sessions.get(displayId) === s) this.sessions.set(displayId, { ...s, busy: false, current: null, pending: undefined, message: err instanceof Error ? err.message : "That didn't start.", messageUntil: this.now() + 120_000 });
      throw err;
    } finally {
      s.busy = false;
    }
  }

  private async startCurrent(s: Session, tv: VideoTv, resume: boolean, o: { at?: number; emit?: boolean } = {}) {
    const source = this.o.source();
    const id = s.queue[s.index]!;
    const item = await source.item(id);
    const profile = this.profile(tv);
    // Staff's choice applies to the item it was made on (the first of a series: its next
    // episode); the next ones get the same languages.
    if (s.firstChoice) {
      s.prefs = prefsFrom(item, s.firstChoice);
      s.firstChoice = undefined;
    } else if (s.choices?.has(id)) {
      // Picked on the sheet when it was queued: exactly that, and its languages go on from here.
      s.prefs = prefsFrom(item, s.choices.get(id)!);
      s.choices.delete(id);
    }
    const tracks = tracksFor(s.prefs, item);
    // A Roku's built-in player always starts from the beginning (and can't seek); so does a
    // Venuebox app that says it can't seek.
    const startAt = !canSeek(tv) ? undefined : o.at != null ? (o.at > 5 ? o.at : undefined) : resume && item.resumeSec && item.resumeSec > 30 ? item.resumeSec : undefined;
    const native = tv.formats?.tracks === true;
    const title = item.kind === "episode" && item.seriesTitle ? `${item.seriesTitle}: ${item.title}` : item.title;
    s.pending = { itemId: id, title, ...(item.poster ? { poster: item.poster } : {}) };
    // Quality. Staff's 1080p or 720p is a plain cap. Auto sends the best the TV takes, and
    // falls back to 1080p when that can't work: subtitles burned into 4K (the server converts
    // the whole picture, too slowly at 4K), a conversion that can't keep up, or a TV that
    // refuses the 4K stream (pollOne). Original never falls back.
    const quality = s.quality ?? "auto";
    const auto = quality === "auto";
    let cap: 1080 | 720 | undefined = quality === "1080" ? 1080 : quality === "720" ? 720 : auto && s.cap1080 === id ? 1080 : undefined;
    const ask = () => source.playback(id, cap ? shrink(profile, cap) : profile, { startAt, ...tracks, native });
    const drop = (old: Playback) => (old.directPlay ? Promise.resolve() : source.reportStop(old.session, { positionSec: old.startAt ?? 0 }).catch(() => undefined));
    let pb = await ask();
    const above = (h: number) => profile.maxHeight > h && (pb.sourceHeight ?? 0) > h;
    let why: string | undefined = auto && cap ? "4K didn't play" : undefined;
    if (auto && !cap && above(1080) && pb.burned != null) {
      cap = 1080;
      why = "burning subtitles into 4K is too slow";
      pb = await ask();
    }
    if (!pb.directPlay && this.o.warm) {
      const deadline = Date.now() + READY_BUDGET_MS;
      let w = await this.o.warm(pb.url, pb.startAt, deadline);
      if (auto && !cap && above(1080) && (!w.ok || (w.speed != null && w.speed < MIN_SPEED))) {
        log.warn("player", "4K is too much for the server: falling back to 1080p", { tv: tv.name, title, problem: w.problem, firstMs: w.firstMs, speed: w.speed });
        why = w.ok ? "the server converts 4K too slowly" : "the server couldn't convert it in 4K";
        await drop(pb);
        cap = 1080;
        pb = await ask();
        w = await this.o.warm(pb.url, pb.startAt, deadline);
      }
      if (!w.ok && this.sessions.get(s.displayId) === s) {
        log.warn("player", "the server couldn't get it ready: asking once more", { tv: tv.name, title, problem: w.problem, firstMs: w.firstMs });
        await drop(pb);
        pb = await ask();
        w = await this.o.warm(pb.url, pb.startAt, Date.now() + RETRY_BUDGET_MS);
      }
      if (!w.ok) {
        await drop(pb);
        throw new PlayError(`The media server couldn't get that ready for ${tv.name}: ${w.problem ?? "it didn't answer"}.`, 502);
      }
      log.info("player", "the server has it ready", { tv: tv.name, title, ok: w.ok, firstMs: w.firstMs, waitedMs: Date.now() - (deadline - READY_BUDGET_MS) });
      if (w.speed != null && w.speed < 1) log.warn("player", "the server converts this slower than it plays", { tv: tv.name, title, speed: w.speed });
    }
    const big = above(1080) && !cap;
    const shrunkTo = cap && above(cap) ? cap : undefined;
    if (shrunkTo) pb = { ...pb, reasons: [`shrunk to ${shrunkTo}p${why ? ` (${why})` : ""}`, ...pb.reasons.filter((r) => !/ is above /.test(r))] };
    // Staff pressed Stop (or picked something else) while it was getting ready: it never goes on.
    if (this.sessions.get(s.displayId) !== s) {
      await drop(pb);
      throw new PlayError("Stopped before it started.");
    }
    const poster = source.tvPosterUrl(id);
    const askedAt = Date.now();
    const r = await this.o.video.play(tv.id, { url: pb.url, mime: pb.mime, title, ...(poster ? { poster } : {}), ...(pb.startAt ? { startAt: pb.startAt } : {}), ...(pb.tracks ? { tracks: pb.tracks } : {}) });
    if (!r.ok) log.warn("player", "the TV refused the video", { tv: tv.name, title, reason: r.reason, message: r.message, boxMs: Date.now() - askedAt });
    if (!r.ok) throw new PlayError(r.message || reasonWords(r.reason) || `${tv.name} didn't take the video${r.reason ? ` (${r.reason})` : ""}.`);
    const now = this.now();
    s.message = undefined;
    s.pending = undefined;
    s.current = {
      itemId: id,
      title,
      ...(item.subtitle && item.kind === "episode" ? { subtitle: item.subtitle } : {}),
      ...(item.poster ? { poster: item.poster } : {}),
      ...(item.runtimeSec ? { durationSec: item.runtimeSec } : {}),
      session: pb.session,
      state: "starting",
      position: pb.startAt ?? 0,
      startedAt: now,
      seen: false,
      lastReportAt: now,
      lastReported: "",
      ...(item.tracks ? { tracks: item.tracks } : {}),
      ...(pb.audioIndex != null ? { audioIndex: pb.audioIndex } : {}),
      subtitleIndex: pb.subtitleIndex,
      burned: pb.burned,
      native,
      big,
      ...(shrunkTo ? { shrunkTo } : {}),
      gotPosition: false,
      movedAt: now,
      reportFails: 0,
    };
    log.info("player", "playing", { tv: tv.name, title, boxMs: Date.now() - askedAt, method: pb.session.method, why: pb.reasons.join("; ") || undefined, startAt: pb.startAt, audio: pb.audioIndex, subtitle: pb.subtitleIndex ?? undefined, quality: quality === "auto" ? undefined : quality });
    await source.reportStart(pb.session, { positionSec: pb.startAt ?? 0 }).catch((err) => log.warn("player", "report start failed", { err: String(err) }));
    if (o.emit !== false) this.o.emit("video_started", { tv: tv.name, title });
    return { title, method: pb.session.method, reasons: pb.reasons };
  }

  async control(displayId: string, action: "pause" | "resume" | "stop" | "forward" | "back" | { seek: number }): Promise<void> {
    const s = this.sessions.get(displayId);
    if (action === "stop") {
      if (!s) {
        // Not ours (a restart, or someone else's): still ask the TV to stop.
        const r = await this.o.video.control(displayId, "stop");
        if (!r.ok) throw new PlayError(r.message || "The TV didn't stop.");
        return;
      }
      // Still getting ready: the start is called off. The TV is only told to stop when it has
      // something on (the movie this one replaces); a stop to a TV showing nothing can close its
      // app (a Roku's Home).
      const stopTv = s.current != null || !s.busy || (await this.o.video.status(displayId).then((st) => st.state === "playing" || st.state === "paused", () => true));
      if (!s.current && s.busy) log.info("player", "stopped while starting", { tv: s.tvName, title: s.pending?.title ?? s.label, stopTv });
      await this.end(displayId, { emit: true, stopTv });
      return;
    }
    const c = s?.current;
    if (!c) throw new PlayError("Nothing is playing on that TV.");
    let a: VideoAction;
    if (typeof action === "object" || action === "forward" || action === "back") {
      const tv = (await this.tvs()).find((t) => t.id === displayId);
      if (tv && !canSeek(tv)) throw new PlayError(`${tv.name} can't skip: its player doesn't seek.`);
    }
    if (action === "forward" || action === "back") {
      const to = Math.max(0, c.position + (action === "forward" ? 30 : -30));
      a = { seek: c.durationSec ? Math.min(to, c.durationSec - 5) : to };
    } else a = action;
    const r = await this.o.video.control(displayId, a);
    if (!r.ok) throw new PlayError(r.message || "The TV didn't do that.");
    if (a === "pause") c.state = "paused";
    else if (a === "resume") c.state = "playing";
    else if (typeof a === "object") c.position = a.seek;
    await this.report("progress", c);
  }

  /**
   * Another audio track or subtitle on what's playing. The TV's own player can't switch, so the
   * stream starts again with them, at the same spot (a Roku, which can't start part-way, from
   * the beginning). The rest of a series or collection gets the same languages.
   */
  async setTracks(displayId: string, choice: TrackChoice): Promise<{ inPlace: boolean; restartedAt?: number }> {
    const s = this.sessions.get(displayId);
    const c = s?.current;
    if (!s || !c) throw new PlayError("Nothing is playing on that TV.");
    if (s.busy) throw new PlayError("That TV is still switching: try again in a moment.");
    const tv = (await this.tvs()).find((t) => t.id === displayId) ?? (await this.tvs(true)).find((t) => t.id === displayId);
    if (!tv) throw new PlayError("The box doesn't know that TV any more.", 404);
    if (choice.audioIndex != null && !c.tracks?.audio.some((a) => a.index === choice.audioIndex)) throw new PlayError("That audio track isn't in this file.", 400);
    if (choice.subtitleIndex != null && !c.tracks?.subtitles.some((t) => t.index === choice.subtitleIndex)) throw new PlayError("Those subtitles aren't in this file.", 400);
    const want = { audio: choice.audioIndex ?? c.tracks?.defaultAudio, sub: choice.subtitleIndex ?? null };
    if (c.native && (await this.switchInPlace(s, c, want))) {
      s.prefs = prefsFrom({ id: c.itemId, ...(c.tracks ? { tracks: c.tracks } : {}) }, choice);
      log.info("player", "tracks switched on the TV", { tv: tv.name, audio: want.audio, subtitle: want.sub ?? undefined });
      return { inPlace: true };
    }
    const at = canSeek(tv) ? Math.max(0, Math.round(c.position) - 3) : 0;
    const prev = s.prefs;
    s.prefs = prefsFrom({ id: c.itemId, ...(c.tracks ? { tracks: c.tracks } : {}) }, choice);
    // Tell the server where the old stream stopped (and end its transcode) before the new one.
    s.busy = true;
    await this.report("stop", c);
    s.current = null;
    try {
      await this.startCurrent(s, tv, false, { at, emit: false });
    } catch (err) {
      // Put the old choice back and the old item on again, so the TV isn't left with nothing.
      s.prefs = prev;
      log.warn("player", "changing tracks failed", { tv: tv.name, err: String(err) });
      await this.startCurrent(s, tv, false, { at, emit: false }).catch(() => undefined);
      throw err;
    } finally {
      s.busy = false;
    }
    log.info("player", "tracks changed", { tv: tv.name, audio: choice.audioIndex, subtitle: choice.subtitleIndex ?? undefined, at });
    return { inPlace: false, restartedAt: at };
  }

  /**
   * Another picture quality for what's playing and the rest of its queue. The stream starts
   * again at the same spot (a TV that can't start part-way: from the beginning).
   */
  async setQuality(displayId: string, quality: Quality): Promise<{ restartedAt: number }> {
    const s = this.sessions.get(displayId);
    const c = s?.current;
    if (!s || !c) throw new PlayError("Nothing is playing on that TV.");
    if (s.busy) throw new PlayError("That TV is still switching: try again in a moment.");
    const tv = (await this.tvs()).find((t) => t.id === displayId) ?? (await this.tvs(true)).find((t) => t.id === displayId);
    if (!tv) throw new PlayError("The box doesn't know that TV any more.", 404);
    const at = canSeek(tv) ? Math.max(0, Math.round(c.position) - 3) : 0;
    const prev = { quality: s.quality, cap1080: s.cap1080 };
    s.quality = quality === "auto" ? undefined : quality;
    s.cap1080 = undefined;
    s.busy = true;
    await this.report("stop", c);
    s.current = null;
    try {
      await this.startCurrent(s, tv, false, { at, emit: false });
    } catch (err) {
      // Put the old quality back and the movie on again, so the TV isn't left with nothing.
      s.quality = prev.quality;
      s.cap1080 = prev.cap1080;
      log.warn("player", "changing quality failed", { tv: tv.name, err: String(err) });
      await this.startCurrent(s, tv, false, { at, emit: false }).catch(() => undefined);
      throw err;
    } finally {
      s.busy = false;
    }
    log.info("player", "quality changed", { tv: tv.name, quality, at });
    return { restartedAt: at };
  }

  /**
   * Auto quality: a 4K stream the TV refused, or never showed, is tried once more at 1080p.
   * True: it was (the caller is done with this TV for now).
   */
  private async fallBack(s: Session, c: Current, why: string): Promise<boolean> {
    if (!c.big || (s.quality ?? "auto") !== "auto" || s.cap1080 === c.itemId) return false;
    const tv = (await this.tvs()).find((t) => t.id === s.displayId);
    if (!tv) return false;
    log.warn("player", "the TV didn't play the 4K stream: trying 1080p", { tv: s.tvName, title: c.title, why });
    s.cap1080 = c.itemId;
    const at = canSeek(tv) && c.position > 5 ? Math.max(0, Math.round(c.position) - 3) : 0;
    s.busy = true;
    try {
      await this.report("stop", c);
      s.current = null;
      await this.startCurrent(s, tv, false, { at, emit: false });
      return true;
    } catch (err) {
      log.warn("player", "the 1080p fallback didn't start", { tv: s.tvName, err: String(err) });
      s.current = c;
      return false;
    } finally {
      s.busy = false;
    }
  }

  /**
   * Asks a player that switches tracks itself to do it. False: it can't (the track isn't in
   * its stream, or a burned-in subtitle must go), so the stream has to start again.
   */
  private async switchInPlace(s: Session, c: Current, want: { audio?: number; sub: number | null }): Promise<boolean> {
    if (c.burned != null && want.sub !== c.burned) return false;
    if (want.audio != null && want.audio !== c.audioIndex) {
      const r = await this.o.video.control(s.displayId, { audio: audioTrackId(want.audio) });
      if (!r.ok) return false;
      c.audioIndex = want.audio;
      c.seenAudio = audioTrackId(want.audio);
    }
    if (want.sub !== c.subtitleIndex) {
      const r = await this.o.video.control(s.displayId, { subtitle: want.sub == null ? null : subtitleTrackId(want.sub) });
      if (!r.ok) return false;
      c.subtitleIndex = want.sub;
      c.seenSubtitle = want.sub == null ? null : subtitleTrackId(want.sub);
    }
    return true;
  }

  /** Something asked on the TV's own remote that only we can do (SDK 0.19.0). */
  private async remoteAsked(s: Session, c: Current, items: VideoRemote[]): Promise<void> {
    for (const a of items) {
      if (this.sessions.get(s.displayId) !== s || s.current !== c) return;
      const tv = (await this.tvs()).find((t) => t.id === s.displayId);
      if (!tv) return;
      if (a === "next" || a === "previous") {
        const to = a === "next" ? s.index + 1 : c.position > 10 || s.index === 0 ? s.index : s.index - 1;
        if (to >= s.queue.length) {
          log.info("player", "next asked on the TV: nothing after this", { tv: s.tvName });
          continue;
        }
        log.info("player", `${a} asked on the TV`, { tv: s.tvName });
        await this.goTo(s, tv, to).catch((err) => log.warn("player", `${a} didn't start`, { tv: s.tvName, err: String(err) }));
        return;
      }
      // A track the player couldn't switch to by itself: a new stream with it.
      const choice: TrackChoice = { ...(c.audioIndex != null ? { audioIndex: c.audioIndex } : {}), subtitleIndex: c.subtitleIndex };
      if ("audio" in a) {
        const i = trackIndexOf(a.audio, "audio");
        if (i == null || !c.tracks?.audio.some((t) => t.index === i)) continue;
        choice.audioIndex = i;
      } else {
        const i = a.subtitle == null ? null : trackIndexOf(a.subtitle, "subtitle");
        if (i === undefined || (i != null && !c.tracks?.subtitles.some((t) => t.index === i))) continue;
        choice.subtitleIndex = i;
      }
      await this.setTracks(s.displayId, choice).catch((err) => log.warn("player", "a track asked on the TV didn't start", { tv: s.tvName, err: String(err) }));
      return;
    }
  }

  /** Closing time: stops every TV that has something on, keeping the resume points. Answers their names. */
  async stopAll(): Promise<string[]> {
    const names: string[] = [];
    for (const s of [...this.sessions.values()]) {
      if (!s.current) continue;
      names.push(s.tvName);
      await this.end(s.displayId, { emit: true, stopTv: true });
    }
    return names;
  }

  /** Ends a TV's session: tells the server where it stopped, optionally stops the TV. */
  async end(displayId: string, o: { emit: boolean; stopTv: boolean; message?: string }): Promise<void> {
    const s = this.sessions.get(displayId);
    if (!s) return;
    this.sessions.delete(displayId);
    if (o.stopTv) {
      const r = await this.o.video.control(displayId, "stop").catch((err) => ({ ok: false, message: String(err) }));
      if (!r.ok) log.warn("player", "the TV didn't stop", { tv: s.tvName, message: r.message });
    }
    if (s.current) await this.report("stop", s.current);
    if (o.message) this.sessions.set(displayId, { ...s, current: null, message: o.message, messageUntil: this.now() + 120_000 });
    if (o.emit) this.o.emit("video_stopped", { tv: s.tvName });
  }

  private async report(kind: "progress" | "stop", c: Current): Promise<void> {
    const source = this.o.source();
    const p = { positionSec: c.position, paused: c.state === "paused" };
    c.lastReportAt = this.now();
    c.lastReported = `${c.state}`;
    try {
      if (kind === "stop") await source.reportStop(c.session, p);
      else await source.reportProgress(c.session, p);
      c.reportFails = 0;
    } catch (err) {
      if (err instanceof SourceError && err.kind === "not-found") return;
      // A server that is away fails every report: say so once, then every 30th time.
      c.reportFails += 1;
      if (c.reportFails === 1 || c.reportFails % 30 === 0) log.warn("player", `report ${kind} failed`, { err: String(err), times: c.reportFails });
    }
  }

  // ---------------------------------------------------------------- polling

  /** One pass over the TVs that are playing something (the timer calls it; tests too). */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      for (const s of [...this.sessions.values()]) await this.pollOne(s).catch((err) => log.warn("player", "status failed", { tv: s.tvName, err: String(err) }));
    } finally {
      this.ticking = false;
    }
  }

  private async pollOne(s: Session): Promise<void> {
    if (s.busy) return;
    const c = s.current;
    if (!c) {
      if ((s.messageUntil ?? 0) <= this.now()) this.sessions.delete(s.displayId);
      return;
    }
    const st = await this.o.video.status(s.displayId);
    if (this.sessions.get(s.displayId) !== s || s.current !== c) return; // replaced meanwhile
    const now = this.now();
    if (typeof st.position === "number") {
      if (Math.abs(st.position - c.position) >= 1) c.movedAt = now;
      c.position = st.position;
      if (!c.gotPosition) {
        // One line per play: how long the TV took to show where it is.
        log.info("player", "the TV reports its place", { tv: s.tvName, afterSec: Math.round((now - c.startedAt) / 1000) });
        this.reportsPosition.add(s.displayId);
      }
      c.gotPosition = true;
    }
    if (st.duration && st.duration > 0) c.durationSec = Math.round(st.duration);
    // "Playing" with no place in the movie: the TV took the link but shows no picture (an
    // Apple TV shows a "no" sign and keeps saying playing).
    if (st.state === "playing" && !c.gotPosition && this.reportsPosition.has(s.displayId) && now - c.startedAt >= (this.o.noPictureMs ?? 60_000) && (await this.fallBack(s, c, "no picture"))) return;

    if (c.native && (st.state === "playing" || st.state === "paused")) {
      // A change made on the TV itself (its remote or menu): follow it, and let the rest of a
      // series keep those languages.
      const audio = typeof st.audio === "string" ? st.audio : undefined;
      const sub = st.subtitle === null ? null : typeof st.subtitle === "string" ? st.subtitle : undefined;
      let changed = false;
      if (audio !== undefined && c.seenAudio !== undefined && audio !== c.seenAudio) {
        const i = trackIndexOf(audio, "audio");
        if (i != null) (c.audioIndex = i), (changed = true);
      }
      if (sub !== undefined && c.seenSubtitle !== undefined && sub !== c.seenSubtitle) {
        const i = sub == null ? null : trackIndexOf(sub, "subtitle");
        if (i !== undefined) (c.subtitleIndex = i), (changed = true);
      }
      if (audio !== undefined) c.seenAudio = audio;
      if (sub !== undefined) c.seenSubtitle = sub;
      if (changed) {
        s.prefs = prefsFrom({ id: c.itemId, ...(c.tracks ? { tracks: c.tracks } : {}) }, { ...(c.audioIndex != null ? { audioIndex: c.audioIndex } : {}), subtitleIndex: c.subtitleIndex });
        log.info("player", "tracks changed on the TV", { tv: s.tvName, audio: c.audioIndex, subtitle: c.subtitleIndex ?? undefined });
        // A burned-in subtitle can't be taken away by the player: a new stream without it.
        if (c.burned != null && c.subtitleIndex !== c.burned) {
          const tv = (await this.tvs()).find((t) => t.id === s.displayId);
          if (tv) {
            await this.setTracks(s.displayId, { ...(c.audioIndex != null ? { audioIndex: c.audioIndex } : {}), subtitleIndex: c.subtitleIndex }).catch((err) => log.warn("player", "dropping the burned-in subtitle failed", { tv: s.tvName, err: String(err) }));
            return;
          }
        }
      }
    }
    if (st.remote?.length && (st.state === "playing" || st.state === "paused")) {
      c.seen = true;
      c.state = st.state;
      await this.remoteAsked(s, c, st.remote);
      if (s.current !== c) return;
    }
    if ((st.state === "playing" || st.state === "paused") && now - c.movedAt >= (c.gotPosition ? IDLE_MS : IDLE_NO_PLACE_MS)) {
      // Left on: paused, or stuck on one second, for hours. Keep the resume point and let go.
      log.info("player", "left on with nothing moving: stopped", { tv: s.tvName, title: c.title, position: Math.round(c.position) });
      await this.end(s.displayId, { emit: true, stopTv: true });
      return;
    }
    if (st.state === "playing" || st.state === "paused") {
      c.seen = true;
      const changed = c.state !== st.state;
      c.state = st.state;
      if (changed || now - c.lastReportAt >= (this.o.progressMs ?? 10_000)) await this.report("progress", c);
      return;
    }
    if (st.state === "error") {
      if (now - c.startedAt < 180_000 && (await this.fallBack(s, c, st.message ?? "error"))) return;
      log.warn("player", "the TV reported an error", { tv: s.tvName, title: c.title, message: st.message });
      await this.end(s.displayId, { emit: true, stopTv: false, message: st.message ? `The TV couldn't play it: ${st.message}` : "The TV couldn't play it." });
      return;
    }
    // stopped
    if (!c.seen) {
      if (now - c.startedAt < (this.o.startTimeoutMs ?? 45_000)) return; // still starting
      log.warn("player", "the TV never started", { tv: s.tvName, title: c.title });
      await this.end(s.displayId, { emit: true, stopTv: false, message: "The TV didn't start playing. Check it's on and try again." });
      return;
    }
    const nearEnd = c.durationSec ? c.position >= c.durationSec - Math.min(120, c.durationSec * 0.05) : false;
    // Stopped long after the picture last moved (the box ends a video left on, even one paused
    // in the credits): that is not a movie ending, so nothing may start after it.
    const stale = now - c.movedAt >= STALE_END_MS;
    if (nearEnd && !stale) {
      // Finished: the server marks it watched; go on to the next one in the queue.
      if (c.durationSec) c.position = c.durationSec;
      await this.report("stop", c);
      s.current = null;
      if (s.index + 1 < s.queue.length) {
        s.index += 1;
        const tv = (await this.tvs()).find((t) => t.id === s.displayId);
        if (tv) {
          try {
            await this.startCurrent(s, tv, false);
            return;
          } catch (err) {
            log.warn("player", "next in the queue didn't start", { tv: s.tvName, err: String(err) });
          }
        }
      }
      this.sessions.delete(s.displayId);
      this.o.emit("video_stopped", { tv: s.tvName });
      await Promise.resolve(this.o.onFinished?.(s.displayId)).catch((err) => log.warn("player", "after-the-movie step failed", { err: String(err) }));
      return;
    }
    // Stopped part-way on the TV itself (its remote), or by the box: keep the resume point, let go.
    log.info("player", "stopped on the TV", { tv: s.tvName, title: c.title, position: Math.round(c.position) });
    await this.end(s.displayId, { emit: true, stopTv: false });
  }
}
