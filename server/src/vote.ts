// The guest vote: staff pick a few movies, guests vote on the public page, and the winner goes
// on a TV. One vote at a time, kept in memory (an app restart ends it). Guests are counted by
// an id their browser keeps. Everyone on the venue's Wi-Fi arrives from one address, so in the
// building only a script is slowed down (new voters per minute); from outside the venue, a
// few voters per address.

import type { ItemDetail, SetItem, VoteCloses, VoteOption, VotePublic, VoteStaff } from "@movies/shared";
import { randomUUID } from "node:crypto";
import { log } from "./log.js";

export class VoteError extends Error {
  constructor(
    message: string,
    readonly status = 409,
  ) {
    super(message);
  }
}

export interface VoteDeps {
  now?: () => number;
  /** The TV's name, or undefined when the box doesn't list it. */
  tvName(displayId: string): string | undefined;
  /** Something is on that TV right now. */
  isPlaying(displayId: string): boolean;
  /** Plays these media-server ids one after another (one id: a movie). label: a set's name. */
  play(displayId: string, itemIds: string[], label: string): Promise<unknown>;
}

export const MAX_OPTIONS = 8;
const MAX_VOTERS = 5000;
/** Outside the venue: voters per network address. */
const MAX_PER_ADDRESS = 6;
/** In the venue (one shared address): new voters per minute, to stop a script, not people. */
const MAX_NEW_PER_MINUTE = 30;
const VOTER_ID = /^[A-Za-z0-9_-]{16,64}$/;
/** A set has no hard limit (we suggest 6); this only stops a runaway list. */
export const MAX_SET_ITEMS = 50;

/** A set's media-server movies, in order: the ones that can play. */
export const playableIds = (o: VoteOption): string[] => (o.items ? o.items.filter((i) => !i.manual).map((i) => i.itemId) : o.manual ? [] : [o.itemId]);

export class Vote {
  private options: VoteOption[] = [];
  private open = false;
  private displayId: string | undefined;
  private closes: VoteCloses = "manual";
  private closesAt: number | undefined;
  /** When an open vote closes by itself (ms), for the TV scene's countdown. */
  get closesAtMs(): number | undefined {
    return this.open ? this.closesAt : undefined;
  }
  /** Off (the default): the winner waits for staff to review the result and press play. */
  private autoPlay = false;
  private votes = new Map<string, string>();
  private perAddress = new Map<string, Set<string>>();
  private recent = new Map<string, number[]>();
  /** The winner of the last round, waiting to go on (or for staff to start it). */
  private winner: { itemId: string; title: string; displayId?: string; votes: number; manual?: boolean; poster?: string; ids: string[]; items?: string[]; skipped?: string[] } | undefined;
  private note: string | undefined;
  /** The last round's final count, for staff to review before they play the winner. */
  private results: { title: string; votes: number }[] | undefined;
  private readonly now: () => number;

  constructor(private readonly d: VoteDeps) {
    this.now = d.now ?? Date.now;
  }

  // ---------------------------------------------------------------- staff

  add(item: Pick<ItemDetail, "id" | "kind" | "title" | "year" | "runtimeSec" | "poster">): void {
    if (this.open) throw new VoteError("The vote is open: close it before changing the movies.");
    if (item.kind !== "movie" && item.kind !== "episode") throw new VoteError("Only a movie or an episode can go in a vote.", 400);
    if (this.options.some((o) => o.itemId === item.id)) return;
    if (this.options.length >= MAX_OPTIONS) throw new VoteError(`A vote takes up to ${MAX_OPTIONS} movies.`, 400);
    this.options.push({ itemId: item.id, title: item.title, ...(item.year ? { year: item.year } : {}), ...(item.runtimeSec ? { runtimeSec: item.runtimeSec } : {}), ...(item.poster ? { poster: item.poster } : {}) });
  }

  /**
   * A movie staff typed in, or found in the movie catalog (not in the library): guests can
   * vote for it, staff put it on. A catalog movie brings its year, runtime, poster and where
   * it can be played.
   */
  addManual(title: string, extra: Pick<VoteOption, "year" | "runtimeSec" | "poster" | "watch"> = {}): void {
    if (this.open) throw new VoteError("The vote is open: close it before changing the movies.");
    const t = title.trim().slice(0, 120);
    if (!t) throw new VoteError("Type the movie's name.", 400);
    if (this.options.some((o) => !o.items && o.title.toLowerCase() === t.toLowerCase())) return;
    if (this.options.length >= MAX_OPTIONS) throw new VoteError(`A vote takes up to ${MAX_OPTIONS} movies.`, 400);
    this.options.push({ itemId: `manual-${randomUUID()}`, title: t, manual: true, ...(extra.year ? { year: extra.year } : {}), ...(extra.runtimeSec ? { runtimeSec: extra.runtimeSec } : {}), ...(extra.poster ? { poster: extra.poster } : {}), ...(extra.watch ? { watch: extra.watch } : {}) });
  }

  /**
   * A set: movies that play one after another if it wins. Items from the media server and
   * typed-in ones can mix; only the media server's play. A set of the same name (any case)
   * is replaced, keeping its id. Returns the option's id.
   */
  addSet(name: string, items: SetItem[]): string {
    if (this.open) throw new VoteError("The vote is open: close it before changing the movies.");
    const n = name.trim().slice(0, 120);
    if (!n) throw new VoteError("Give the set a name.", 400);
    if (items.length < 1) throw new VoteError("Add a movie to the set first.", 400);
    if (items.length > MAX_SET_ITEMS) throw new VoteError(`A set takes up to ${MAX_SET_ITEMS} movies.`, 400);
    const at = this.options.findIndex((o) => o.items && o.title.toLowerCase() === n.toLowerCase());
    if (at < 0 && this.options.length >= MAX_OPTIONS) throw new VoteError(`A vote takes up to ${MAX_OPTIONS} options.`, 400);
    const clean = items.map((i) => ({ itemId: i.itemId, title: i.title.slice(0, 120), ...(i.manual ? { manual: true } : {}), ...(i.year ? { year: i.year } : {}), ...(i.runtimeSec ? { runtimeSec: i.runtimeSec } : {}), ...(i.poster ? { poster: i.poster } : {}), ...(i.manual && i.tmdbId ? { tmdbId: i.tmdbId } : {}), ...(i.manual && i.watch ? { watch: i.watch } : {}) }));
    const playable = clean.filter((i) => !i.manual).length;
    const runtime = clean.reduce((t, i) => t + (i.runtimeSec ?? 0), 0);
    const poster = clean.find((i) => i.poster)?.poster;
    const id = at < 0 ? `set-${randomUUID()}` : this.options[at]!.itemId;
    const option: VoteOption = { itemId: id, title: n, items: clean, playableCount: playable, ...(playable === 0 ? { manual: true } : {}), ...(runtime ? { runtimeSec: runtime } : {}), ...(poster ? { poster } : {}) };
    if (at < 0) this.options.push(option);
    else this.options[at] = option;
    return id;
  }

  remove(itemId: string): void {
    if (this.open) throw new VoteError("The vote is open: close it before changing the movies.");
    this.options = this.options.filter((o) => o.itemId !== itemId);
  }

  /** displayId: the TV the winner plays on. Without one, the winner is only announced. */
  start(o: { displayId?: string; closes: VoteCloses; minutes?: number; autoPlay: boolean }): void {
    if (this.open) throw new VoteError("The vote is already open.");
    if (this.options.length < 2) throw new VoteError("Add at least two options first.", 400);
    if (o.displayId && !this.d.tvName(o.displayId)) throw new VoteError("The box doesn't list that TV.", 400);
    if (o.closes === "movie-end" && !o.displayId) throw new VoteError("Pick the TV whose movie ends the vote.", 400);
    const minutes = Math.min(240, Math.max(1, Math.round(o.minutes ?? 10)));
    this.displayId = o.displayId || undefined;
    this.closes = o.closes;
    this.closesAt = o.closes === "time" ? this.now() + minutes * 60_000 : undefined;
    this.autoPlay = o.autoPlay;
    this.votes.clear();
    this.perAddress.clear();
    this.recent.clear();
    this.winner = undefined;
    this.note = undefined;
    this.results = undefined;
    this.open = true;
    log.info("vote", "opened", { tv: o.displayId ? this.d.tvName(o.displayId) : undefined, movies: this.options.length, closes: o.closes, autoPlay: o.autoPlay });
  }

  /** Closes the vote and settles the winner. finished: the TV's movie just ended by itself. */
  async close(finished = false): Promise<void> {
    if (!this.open) throw new VoteError("No vote is open.");
    this.open = false;
    this.closesAt = undefined;
    const tally = this.tally();
    const best = this.options.map((o) => ({ o, n: tally.get(o.itemId) ?? 0 })).sort((a, b) => b.n - a.n)[0];
    const displayId = this.displayId;
    this.results = this.options.map((o) => ({ title: o.title, votes: tally.get(o.itemId) ?? 0 })).sort((a, b) => b.votes - a.votes);
    if (!best || best.n === 0) {
      this.note = "Nobody voted, so nothing was picked.";
      log.info("vote", "closed with no votes");
      return;
    }
    const ids = playableIds(best.o);
    const playable = ids.length > 0 && !!displayId;
    const skipped = best.o.items?.filter((i) => i.manual).map((i) => i.title);
    this.winner = { itemId: best.o.itemId, title: best.o.title, votes: best.n, ids, ...(playable ? { displayId } : {}), ...(best.o.manual ? { manual: true } : {}), ...(best.o.poster ? { poster: best.o.poster } : {}), ...(best.o.items ? { items: best.o.items.map((i) => i.title) } : {}), ...(skipped?.length ? { skipped } : {}) };
    this.options = [];
    log.info("vote", "closed", { winner: best.o.title, votes: best.n });
    // A typed-in movie, or no TV chosen: the winner is announced, and staff put it on.
    if (!playable) return void (this.note = ids.length ? `"${best.o.title}" won. No TV was picked, so put it on yourself.` : `"${best.o.title}" won. It isn't on the media server, so put it on yourself.`);
    if (skipped?.length) this.note = `"${best.o.title}" won. Not on the media server, so it won't play: ${skipped.join(", ")}.`;
    if (this.autoPlay && (finished || !this.d.isPlaying(displayId!))) await this.playWinner().catch(() => undefined);
  }

  /** Starts the winner now (staff's "Play now", or by itself when the TV is free). */
  async playWinner(): Promise<void> {
    const w = this.winner;
    if (!w) throw new VoteError("There's no winner waiting.");
    if (!w.displayId) throw new VoteError("That winner can't start by itself: it isn't on the media server.");
    try {
      await this.d.play(w.displayId, w.ids, w.title);
      this.winner = undefined;
      this.note = undefined;
      this.results = undefined;
    } catch (err) {
      this.note = `The winner didn't start: ${err instanceof Error ? err.message : String(err)}`;
      log.warn("vote", "the winner didn't start", { title: w.title, err: String(err) });
      throw err;
    }
  }

  /** Throws everything away: the movies, the votes and a waiting winner. */
  clear(): void {
    this.options = [];
    this.open = false;
    this.closesAt = undefined;
    this.votes.clear();
    this.perAddress.clear();
    this.recent.clear();
    this.winner = undefined;
    this.note = undefined;
    this.results = undefined;
  }

  // ---------------------------------------------------------------- timing

  /** Called regularly: closes a timed vote. */
  async tick(): Promise<void> {
    if (this.open && this.closes === "time" && this.closesAt != null && this.now() >= this.closesAt) await this.close().catch((err) => log.warn("vote", "closing failed", { err: String(err) }));
  }

  /** A TV's movie (or queue) ended by itself. */
  async finished(displayId: string): Promise<void> {
    if (this.open && this.closes === "movie-end" && this.displayId === displayId) return void (await this.close(true).catch(() => undefined));
    if (this.winner && this.autoPlay && this.winner.displayId === displayId) await this.playWinner().catch(() => undefined);
  }

  // ---------------------------------------------------------------- guests

  /** inVenue: the box says this guest is in the building (its Wi-Fi or local network). */
  cast(voter: unknown, itemId: unknown, address: string, inVenue = false): void {
    if (!this.open) throw new VoteError("The vote is closed.");
    if (typeof voter !== "string" || !VOTER_ID.test(voter)) throw new VoteError("That vote didn't come through. Reload the page and try again.", 400);
    if (typeof itemId !== "string" || !this.options.some((o) => o.itemId === itemId)) throw new VoteError("That movie isn't in the vote.", 400);
    if (!this.votes.has(voter)) {
      if (this.votes.size >= MAX_VOTERS) throw new VoteError("The vote is full.", 429);
      const ids = this.perAddress.get(address) ?? new Set<string>();
      if (inVenue) {
        const since = this.now() - 60_000;
        const times = (this.recent.get(address) ?? []).filter((t) => t > since);
        if (times.length >= MAX_NEW_PER_MINUTE) throw new VoteError("Lots of votes are coming in. Try again in a minute.", 429);
        times.push(this.now());
        this.recent.set(address, times);
      } else if (ids.size >= MAX_PER_ADDRESS) throw new VoteError("Too many votes from this connection already.", 429);
      ids.add(voter);
      this.perAddress.set(address, ids);
    }
    this.votes.set(voter, itemId);
  }

  // ---------------------------------------------------------------- views

  private tally(): Map<string, number> {
    const t = new Map<string, number>();
    for (const id of this.votes.values()) t.set(id, (t.get(id) ?? 0) + 1);
    return t;
  }

  private view(): Omit<VotePublic, "yourVote"> {
    const tally = this.tally();
    return {
      open: this.open,
      options: this.options.map((o) => ({ ...o, votes: tally.get(o.itemId) ?? 0 })),
      total: this.votes.size,
      ...(this.displayId && (this.open || this.winner) ? { tvName: this.d.tvName(this.displayId) ?? "the TV" } : {}),
      ...(this.open ? { closes: this.closes } : {}),
      ...(this.closesAt != null ? { closesInSec: Math.max(0, Math.round((this.closesAt - this.now()) / 1000)) } : {}),
      ...(this.winner ? { winner: { title: this.winner.title, votes: this.winner.votes, ...(this.winner.manual ? { manual: true } : {}), ...(this.winner.poster ? { poster: this.winner.poster } : {}), ...(this.winner.items ? { items: this.winner.items } : {}) } } : {}),
    };
  }

  /** For guests: nothing while staff are still choosing the movies. */
  publicView(voter?: string): VotePublic | null {
    if (!this.open && !this.winner) return null;
    const mine = voter ? this.votes.get(voter) : undefined;
    return { ...this.view(), ...(mine ? { yourVote: mine } : {}) };
  }

  staffView(): VoteStaff {
    return {
      ...this.view(),
      autoPlay: this.autoPlay,
      ...(this.displayId ? { displayId: this.displayId } : {}),
      ...(this.winner?.displayId ? { winnerItemId: this.winner.itemId, winnerDisplayId: this.winner.displayId } : {}),
      ...(this.note ? { note: this.note } : {}),
      ...(this.results && !this.open ? { results: this.results } : {}),
      ...(this.winner?.displayId ? { winnerTvName: this.d.tvName(this.winner.displayId) ?? "the TV" } : {}),
    };
  }
}
