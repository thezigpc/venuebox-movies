// What the server and the two pages (staff picker, settings) say to each other.

import type { TvProfileId } from "./profiles.js";
import type { WatchInfo } from "./watch.js";

export const DEFAULT_NAME = "Movies";

export type ItemKind = "movie" | "series" | "season" | "episode" | "collection" | "library" | "folder" | "other";

/** A poster in a grid. `poster` is a path on this app's server (never the media server's). */
export interface Card {
  id: string;
  kind: ItemKind;
  title: string;
  year?: number;
  /** A movie's or an episode's length, when the server says. */
  runtimeSec?: number;
  subtitle?: string;
  poster?: string;
  /** Watched to the end before. */
  played?: boolean;
  /** Part-watched: 0..1. */
  progress?: number;
}

export interface Library {
  id: string;
  title: string;
  kind: "movies" | "tvshows" | "boxsets" | "mixed";
  poster?: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** The file behind an item: shown to staff, used to choose direct play or transcode. */
export interface FileDetails {
  container: string;
  video?: { codec: string; width?: number; height?: number; range?: string; bitDepth?: number };
  audio?: { codec: string; channels?: number; language?: string; title?: string };
  bitrate?: number;
  sizeBytes?: number;
  /** How many audio tracks the file has. */
  audioTracks?: number;
}

/** One audio or subtitle track of a file. */
export interface Track {
  /** The server's stream index. */
  index: number;
  /** "Dolby Digital 5.1 - English", "Commentary by the director - English - AAC - Stereo". */
  label: string;
  language?: string;
  codec: string;
  channels?: number;
  /** The file's default track. */
  default: boolean;
  /** Subtitles: only the foreign-language parts. */
  forced?: boolean;
  /** Subtitles: a file next to the video (.srt), not inside it. */
  external?: boolean;
  /** Subtitles: text (SRT, ASS…) rather than pictures (PGS, DVD). */
  text?: boolean;
}

export interface Tracks {
  audio: Track[];
  subtitles: Track[];
  /** The audio track that plays when none is picked. */
  defaultAudio?: number;
}

/**
 * Which tracks to play. Audio: a stream index; absent plays the default. Subtitles: a stream
 * index to burn in; null or absent: none.
 */
/**
 * The picture quality staff ask for. auto: the best the TV takes, shrunk to 1080p when the
 * server can't convert 4K fast enough or the TV refuses it. original: never shrunk.
 */
export type Quality = "auto" | "original" | "1080" | "720";
export const QUALITIES: readonly Quality[] = ["auto", "original", "1080", "720"];

export interface TrackChoice {
  audioIndex?: number;
  subtitleIndex?: number | null;
}

export interface ItemDetail extends Card {
  overview?: string;
  /** Where the server's resume point is (part-watched), seconds. */
  resumeSec?: number;
  file?: FileDetails;
  /** A movie's or an episode's audio and subtitle tracks. */
  tracks?: Tracks;
  /** Seasons of a series, episodes of a season, movies of a collection. */
  children?: Card[];
  seriesTitle?: string;
  /** A movie or episode plays; a series, season or collection plays its next item. */
  playable: boolean;
}

export type TvState = "idle" | "starting" | "playing" | "paused" | "error" | "offline";

export interface NowPlaying {
  itemId: string;
  title: string;
  subtitle?: string;
  poster?: string;
  state: TvState;
  positionSec: number;
  durationSec?: number;
  method: "direct" | "transcode";
  /** What comes after this (a series' next episodes, the rest of a collection). */
  upNext?: string;
  /** How many items wait after this one in the TV's queue (absent: none). */
  queueLeft?: number;
  message?: string;
  /** The tracks of what's playing, and which are on. */
  tracks?: Tracks;
  audioIndex?: number;
  /** The subtitle burned in, or null for none. */
  subtitleIndex?: number | null;
  /** What staff asked for. */
  quality?: Quality;
  /** The picture is shrunk to this height (staff's choice, or auto's fallback). */
  shrunkTo?: number;
}

/** A box TV that can play video. */
/** One item waiting in a TV's queue. at: its place in the whole queue (for remove, play next). */
export interface QueueItem {
  at: number;
  id: string;
  title: string;
  subtitle?: string;
  poster?: string;
  runtimeSec?: number;
  /** The audio and subtitles staff picked when they queued it, in words: "French audio · Spanish subtitles". */
  tracks?: string;
}

/** What waits after the item playing on a TV. more: items past the ones listed. */
export interface QueueView {
  label: string;
  items: QueueItem[];
  more: number;
  /** Nothing is playing: the list waits for staff to start it. */
  waiting?: boolean;
}

export interface TvInfo {
  displayId: string;
  name: string;
  group?: string;
  kind: string;
  model?: string;
  online: boolean;
  profile: TvProfileId;
  /** The profile was chosen from what the box says the TV is (not set by staff). */
  profileAuto: boolean;
  /** The profile's name ("Apple TV 4K", "Venuebox app (Android TV 4K)"). */
  profileLabel: string;
  /** The TV's own maximum bitrate (Mbit/s) and height, before the cap and 4K settings. */
  maxMbps: number;
  maxHeight: number;
  capMbps: number | null;
  allow4k: boolean;
  /** Skip ±30 s and resume points work (not on a Roku, nor a Venuebox app that can't seek). */
  canSeek: boolean;
  /** Its player switches audio and subtitles itself (SDK 0.19.0): no new stream needed. */
  tracksNative: boolean;
  now: NowPlaying | null;
  /** Nothing on, and staff lined up this many to start (the waiting queue). */
  waiting?: number;
}

export interface ServerStatus {
  kind: "jellyfin";
  url: string | null;
  insecure: boolean;
  serverName?: string;
  version?: string;
  signedIn: boolean;
  userName?: string;
  /** The signed-in user is a server admin: warn (its key is in every link). */
  userIsAdmin?: boolean;
  /** SHA-256 fingerprint of the one self-signed certificate we trust, if any. */
  pinned?: string | null;
  problem?: string | null;
}

/** The certificate a server showed that isn't trusted: staff may pin it. */
export interface CertOffer {
  fingerprint: string;
  subject?: string;
  issuer?: string;
  validTo?: string;
  selfSigned: boolean;
  reason: string;
}

export interface TestResult {
  ok: boolean;
  serverName?: string;
  version?: string;
  product?: string;
  error?: string;
  cert?: CertOffer;
}

/** Why the TVs can't be played on, in words, or null when they can. */
export type VideoProblem = "standalone" | "box-too-old" | null;

/** When a guest vote closes: after some minutes, when the TV's movie ends, or when staff close it. */
export type VoteCloses = "time" | "movie-end" | "manual";

/** A movie staff typed in for the guest page ("Playing tonight"): no media server needed. */
export interface TonightEntry {
  id: string;
  title: string;
  /** When or where, as staff wrote it: "8:00 pm", "Patio TV after the game". */
  when?: string;
  /** It's on right now. */
  onNow: boolean;
  /** Found in the library (not typed): its year and signed poster path. */
  year?: number;
  poster?: string;
  /** Found in the movie catalog (TMDB): where it can be played. */
  watch?: WatchInfo;
  /** Staff only: it's in the library, so it can go in a TV's queue. */
  canQueue?: boolean;
}

/** One movie in a set: from the media server (itemId) or typed in by staff (manual). */
export interface SetItem {
  itemId: string;
  title: string;
  manual?: boolean;
  year?: number;
  runtimeSec?: number;
  poster?: string;
  /** From the movie catalog (manual, not in the library): its TMDB id, and where it can be played. */
  tmdbId?: number;
  watch?: WatchInfo;
}

/** A set staff saved for another night: a name and its movies, in the order they play. */
export interface SavedSet {
  id: string;
  name: string;
  items: SetItem[];
}

/** We suggest at most this many movies in a set (no hard limit). */
export const SET_SUGGESTED_MAX = 6;

export interface VoteOption {
  /** The option's id (a movie's id, or "set-…" for a set). */
  itemId: string;
  /** The movie's title, or the set's name. */
  title: string;
  /** Typed in by staff, not from the media server: it can't start on a TV by itself. */
  manual?: boolean;
  year?: number;
  /** A set: all its movies together. */
  runtimeSec?: number;
  /** A set: its first movie's poster. */
  poster?: string;
  /** A set of movies that play one after another, in this order. Absent: a single movie. */
  items?: SetItem[];
  /** A set: how many of its movies are on the media server (they are the ones that play). */
  playableCount?: number;
  /** A single movie from the movie catalog (manual): where it can be played. */
  watch?: WatchInfo;
}

/**
 * A movie from the movie catalog (TMDB), outside the venue's library. It can go in the vote,
 * a set or tonight's list as a named movie (it doesn't play from here); `watch` says where it
 * can be played. `poster` is a signed path on this app, like the library's.
 */
export interface CatalogMovie {
  tmdbId: number;
  title: string;
  year?: number;
  runtimeSec?: number;
  overview?: string;
  poster?: string;
  watch?: WatchInfo;
}

/** A catalog search: its movies that aren't in the library (those show as library results). */
export interface CatalogSearch {
  catalog: CatalogMovie[];
  /** Why the catalog couldn't be searched just now ("TMDB refused the key."). */
  problem?: string;
}

/** The movie catalog's settings as the pages see them. The key itself never leaves the server. */
export interface CatalogStatus {
  provider: "tmdb";
  /** A key is saved. */
  keySet: boolean;
  /** "library": search only the media server; "both": the catalog too (needs a key). */
  scope: "library" | "both";
  /** Country for where-to-watch (ISO 3166-1, "US"). */
  region: string;
  /** Staff search reaches the catalog. */
  on: boolean;
  problem?: string;
}

/** The vote as guests see it. */
export interface VotePublic {
  open: boolean;
  options: (VoteOption & { votes: number })[];
  /** How many guests have voted. */
  total: number;
  /** The TV the winner plays on. */
  tvName?: string;
  closes?: VoteCloses;
  closesInSec?: number;
  /** The last round's winner, waiting to go on. `items`: a set's titles, in order. */
  winner?: { title: string; votes: number; manual?: boolean; poster?: string; items?: string[] };
  /** The option this guest voted for. */
  yourVote?: string;
}

export interface VoteStaff extends Omit<VotePublic, "yourVote"> {
  autoPlay: boolean;
  displayId?: string;
  winnerItemId?: string;
  winnerDisplayId?: string;
  /** Something staff should know ("Nobody voted"). */
  note?: string;
  /** The last round's final count, the most votes first, for staff to review. */
  results?: { title: string; votes: number }[];
  /** The TV the waiting winner would play on. */
  winnerTvName?: string;
}

/** The guest page: what's on, and the vote. No links, no server details. */
export interface PublicState {
  name: string;
  playing: { tv: string; title: string; subtitle?: string; poster?: string; paused: boolean; progress?: number; endsInSec?: number }[];
  /** Typed in by staff. */
  tonight: TonightEntry[];
  vote: VotePublic | null;
  /** The box vouches for this visitor as staff: show them the way to the staff page. */
  staff?: boolean;
}

/**
 * The TV screen (routes.table "/tv"): what a TV shows while it waits for a movie. Public, like
 * the guest page: titles, progress and signed poster paths only, never a link.
 */
export interface TvBoard {
  name: string;
  /** The TV this screen is on, when the box says (its signed screen header). */
  here?: { name: string };
  /** What's on the TVs now. */
  playing: PublicState["playing"];
  tonight: TonightEntry[];
  vote: Omit<VotePublic, "yourVote"> | null;
  /** The vote's winner plays on this TV (or no TV is known for this screen). */
  voteHere: boolean;
  /** Picked and waiting for staff to press play: the vote's winner. */
  upNext?: { title: string; poster?: string; votes: number; tvName?: string; items?: string[] };
}

export interface StaffState {
  name: string;
  ready: boolean;
  server: ServerStatus;
  tvs: TvInfo[];
  video: { problem: VideoProblem; fake: boolean };
  vote: VoteStaff;
  tonight: TonightEntry[];
  /** Sets staff saved for another night. */
  sets: SavedSet[];
  /** The movie catalog (TMDB) beyond the library. */
  catalog: CatalogStatus;
  /** The box's TVs that can't play movies from here (Rokus, a Vizio): named when staff cast to one. */
  noVideoTvs: { displayId: string; name: string }[];
}

export interface AdminState extends StaffState {
  settings: {
    name: string;
    /** Stop what's on the TVs this many minutes after closing time. */
    closeStop: { on: boolean; minutes: number };
    /** The venue's business hours as the box gives them: `stopsAt` (ISO) while a closing time is ahead. */
    hours: { known: boolean; why?: "not-set" | "no-timezone" | "unsupported"; stopsAt?: string };
  };
}
