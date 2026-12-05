// Words about sets of movies, shared by the staff, guest and TV pages.

import { runtime, type SetItem } from "@movies/shared";

export const moviesWords = (n: number) => (n === 1 ? "1 movie" : `${n} movies`);

/** The runtimes that are known, added up (0: none are). */
export const totalRuntime = (items: { runtimeSec?: number }[]) => items.reduce((t, i) => t + (i.runtimeSec ?? 0), 0);

/** "3 movies · 5 h 10 min" */
export function setSummary(items: SetItem[]): string {
  const total = totalRuntime(items);
  return [moviesWords(items.length), total ? runtime(total) : ""].filter(Boolean).join(" · ");
}

export const setTitles = (items: SetItem[]) => items.map((i) => i.title).join(", ");
