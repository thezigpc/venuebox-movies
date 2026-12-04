// Steps staff put in a box scene (SDK 0.32.0, manifest sceneActions):
//   - x-vote-open { displayId, movies, minutes, autoPlay }: opens a guest vote for that TV,
//     with the movies staff already lined up, topped up with random ones from the library.
// Staff read the answer in the scene's run list. The box gives a command 5 s.

import type { BarGames } from "@bargames/sdk/server";
import { redact } from "@movies/shared";
import { log } from "./log.js";
import type { MediaSource } from "./sources/types.js";
import { VoteError, type Vote } from "./vote.js";

/** How long x-vote-open waits for the media server before it answers anyway. */
export const VOTE_ANSWER_WITHIN_MS = 3500;

export interface SceneActionDeps {
  bg: BarGames;
  vote: Vote;
  source: () => MediaSource;
  ready: () => boolean;
  /** Refreshes the box's TV list the vote checks the TV against. */
  tvs: () => Promise<unknown>;
  answerWithinMs?: number;
}

const number = (v: unknown, fallback: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback);

type Soon<T> = { done: true; value: T } | { done: false };

async function soon<T>(work: Promise<T>, ms: number): Promise<Soon<T>> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<{ done: false }>((r) => (timer = setTimeout(() => r({ done: false }), ms)));
  const r = await Promise.race([work.then((value) => ({ done: true as const, value })), late]).finally(() => clearTimeout(timer));
  // We stopped waiting: a later error only reaches the log.
  if (!r.done) work.catch((err) => log.warn("vote", "a scene's lookup finished with an error", { err: String(err) }));
  return r;
}

const refuse = (message: string) => ({ ok: false, message });
const reason = (err: unknown) => redact(err instanceof Error ? err.message : String(err)).slice(0, 160);

export function registerSceneActions(o: SceneActionDeps) {
  const { bg, vote } = o;
  const answerWithin = o.answerWithinMs ?? VOTE_ANSWER_WITHIN_MS;

  /** Why a new vote can't open over what's there now. */
  function busy(): string | undefined {
    const v = vote.staffView();
    if (v.open) return "A movie vote is already open.";
    if (v.winner) return "The last vote's winner is still waiting: play it or clear it on the staff page first.";
    return undefined;
  }

  async function openVote(args: Record<string, unknown>) {
    const displayId = typeof args.displayId === "string" ? args.displayId : "";
    const movies = number(args.movies, 4, 2, 6);
    const minutes = number(args.minutes, 10, 0, 120);
    const autoPlay = args.autoPlay === true;
    if (!displayId) return refuse("Pick the TV the winner plays on.");
    if (!o.ready()) return refuse("Movies isn't connected to a media server.");
    const before = busy();
    if (before) return refuse(before);

    const short = vote.staffView().options.length < movies;
    // Asking for the whole number covers any that turn out to be lined up already.
    const [found, refreshed] = await Promise.all([soon(short ? o.source().randomMovies(movies) : Promise.resolve([]), answerWithin), soon(o.tvs(), answerWithin)]);
    if (!found.done) return refuse("The media server didn't answer in time.");
    if (!refreshed.done) log.warn("vote", "the box's TV list is slow: using the last one");

    // Staff (or another scene) may have acted while we waited. No waiting from here on.
    const now = busy();
    if (now) return refuse(now);
    const lined = new Set(vote.staffView().options.map((x) => x.itemId));
    const added: string[] = [];
    // A vote that doesn't open leaves the list as it was: only what we added comes off again.
    const undo = () => added.forEach((id) => vote.remove(id));
    try {
      for (const c of found.value) {
        if (lined.size >= movies) break;
        if (lined.has(c.id)) continue;
        vote.add({ id: c.id, kind: c.kind, title: c.title, ...(c.year ? { year: c.year } : {}), ...(c.poster ? { poster: c.poster } : {}) });
        lined.add(c.id);
        added.push(c.id);
      }
      if (lined.size < 2) {
        undo();
        return refuse("There's no movie to vote on in the library.");
      }
      vote.start({ displayId, closes: minutes === 0 ? "manual" : "time", minutes, autoPlay });
    } catch (err) {
      if (!vote.staffView().open) undo();
      if (err instanceof VoteError) return refuse(err.message);
      throw err;
    }
    const tv = vote.staffView().tvName ?? "the TV";
    log.info("vote", "opened from a scene", { tv, movies: lined.size, minutes, autoPlay });
    const closing = minutes === 0 ? "open until staff close it" : `closes in ${minutes} min`;
    return { ok: true, message: `Vote open on ${tv}: ${lined.size} movies, ${closing}.${autoPlay ? " The winner starts by itself." : ""}` };
  }

  bg.onCommand("x-vote-open", async ({ args }) => {
    try {
      return await openVote((args ?? {}) as Record<string, unknown>);
    } catch (err) {
      log.warn("vote", "a scene couldn't open the vote", { err: String(err) });
      return refuse(`The vote didn't open: ${reason(err)}`);
    }
  });
}
