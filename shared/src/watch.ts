// Where a movie can be played outside the venue's library: the streaming services, rentals
// and purchases TMDB lists for one country (its data comes from JustWatch, which must be
// credited wherever it shows). Names only: no links, so it is safe on the guest page.

export interface WatchInfo {
  /** ISO 3166-1 country code the lists are for ("US"). */
  region: string;
  /** In a subscription (Netflix, Max…). */
  stream: string[];
  /** Free, or free with ads (Tubi, Pluto TV…). */
  free: string[];
  rent: string[];
  buy: string[];
}

/** TMDB's where-to-watch data comes from JustWatch: credit it next to the lists. */
export const WATCH_CREDIT = "Where to watch: JustWatch, via TMDB";

const list = (names: string[], max: number) => (names.length > max ? `${names.slice(0, max).join(", ")} +${names.length - max}` : names.join(", "));

/**
 * One line for staff and guests: "Streaming on Netflix, Max · Rent on Apple TV". Nothing
 * known for the country: "Not streaming in US right now".
 */
export function watchLine(w: WatchInfo | undefined, max = 3): string | undefined {
  if (!w) return undefined;
  const parts: string[] = [];
  if (w.stream.length) parts.push(`Streaming on ${list(w.stream, max)}`);
  if (w.free.length) parts.push(`Free on ${list(w.free, max)}`);
  if (w.rent.length) parts.push(`Rent on ${list(w.rent, max)}`);
  else if (w.buy.length) parts.push(`Buy on ${list(w.buy, max)}`);
  return parts.length ? parts.join(" · ") : `Not streaming in ${w.region} right now`;
}

/** A clean WatchInfo from anything (stored settings, requests): unknown keys dropped. */
export function cleanWatch(v: unknown): WatchInfo | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const names = (x: unknown) => (Array.isArray(x) ? x.filter((n): n is string => typeof n === "string" && !!n.trim()).map((n) => n.trim().slice(0, 60)).slice(0, 20) : []);
  const region = typeof o.region === "string" && /^[A-Z]{2}$/.test(o.region) ? o.region : "";
  if (!region) return undefined;
  return { region, stream: names(o.stream), free: names(o.free), rent: names(o.rent), buy: names(o.buy) };
}
