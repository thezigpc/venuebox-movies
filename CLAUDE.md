# Venuebox Movies: project notes

A box-only app for the Bar Games box. Staff pick a movie on the iPad, and the TV streams it
straight from the venue's Jellyfin server in its own player (Apple TV over AirPlay, Roku's
built-in player). The box hands the TV a link and never carries the video. Never use
doubletake or screen capture for movies.

## Rules
- **The repo is public.** The server address, keys and tokens go only in the app's settings
  in DATA_DIR: never in code, tests, README, commits, logs or memory.
  - `BRIEF.md` (it names the venue's test server) and the creds file are gitignored. Keep it
    that way.
  - Tests use the fake Jellyfin (`server/test/fakes.ts`).
- **Never log a stream URL, token or key.** Every line goes through `redact()`
  (`shared/src/redact.ts`, used by `server/src/log.ts`). Never put links in events.
- **Nothing may depend on the host, port or http/https.** A server move is a settings change
  only.
- Don't edit GameBroker, GameKit or other modules: send platform needs to the GameBroker
  session (ListAgents, "GameBroker Session").
- **Testing on this PC:** check that ports are free first (3017, 7080, 7199). Stop only the
  processes on your own ports, never by name. The venue box is at the venue: ask before
  installing on it.
- **Real-server testing:** the PC is on the Jellyfin allowlist. If the server stops
  answering, ask the user; don't work around it. Credentials come from the user only.

## Code map
- `shared/src`:
  - `url.ts`: normalise the server address;
  - `profiles.ts`: TV profiles as data, `canDirectPlay`, bitrate caps;
  - `redact.ts`; `types.ts`;
  - `watch.ts`: `WatchInfo` (where to watch: names only, never links), `watchLine`, `WATCH_CREDIT`.
- `server/src/sources/types.ts`: the `MediaSource` interface.
  - `jellyfin.ts`: device profile → PlaybackInfo → a direct link or HLS; reporting.
  - `plex.ts`: stub, with notes for building it.
- `server/src/http.ts`: node:http/https, with a SHA-256 certificate pin (a pinned TLS socket
  passed as `createConnection`; **no `agent`** with it) and `probeCertificate`.
- `server/src/warm.ts`: starts and times the server's HLS before the TV gets it.
- `server/src/video.ts`:
  - the box's video calls (`bg.playVideo/videoControl/videoStatus`, detected at run time);
  - the dev fake (`MOVIES_FAKE_TVS=1`), which fetches the link to prove it works.
- `server/src/player.ts`: a session per TV, a queue (series, collection, library shuffle, or
  staff's list via `playList`), status polling, Jellyfin reports, events.
  - Staff's queue (0.13.0): `enqueue` (idle TV, 0.13.1: the waiting queue `waiting`, started by
    `startQueue` / `POST …/queue/start`, taken in by any `begin`, cleared at closing), `queueView`, `removeQueued` /
    `playNextQueued` (by place and id: a moved queue answers 409), `skip` (control "next"; shares
    `goTo` with the TV remote's next). Routes `/api/admin/tvs/:id/queue[/:at[/next]]`.
    `NowPlaying.queueLeft`; `QueueBar` (top of the movies page, 0.13.3) in StaffPage.
  - 0.13.3: `soon()` in app.ts answers play/queue start/next within 6 s (`answerWithinMs`), the rest in the
    background; `Session.pending` shows "starting"; a failed start keeps its message. Tonight entries keep
    `itemId` server-side only (`publicTonight`/`staffTonight`, `canQueue`); `POST …/queue/tonight`.
- `server/src/media.ts`: media_list / media_play / media_stop and status.media.targets.
- `server/src/app.ts`: the HTTP API; `posters.ts`: signed poster links through the app.
- `server/src/vote.ts`: the guest vote (in memory): options from the library or typed, the
  winner through `player.playList`; `Player.onFinished` tells it a movie ended by itself.
  - Sets (0.10.0): `addSet(name, items)` makes one option of an ordered list (same name
    replaces it); `playableIds` = its media-server movies, which play in order; typed ones
    are named in a note. Saved sets: `settings.sets` (`cleanSets`), `POST /sets`,
    `DELETE /sets/:id`; `/vote/options` takes `{ set }` or `{ setId }`. Suggested max 6, no limit
    short of `MAX_SET_ITEMS` (50). Builder in StaffPage (`SetBuilder`); wording in `client/src/sets.ts`.
- `server/src/sceneActions.ts`: box scene steps. `x-vote-open { displayId, movies, sets, minutes,
  autoPlay }`: staff's lined-up options, then `sets` saved sets at random, topped up with
  `source.randomMovies` (movies only, unwatched first) to `movies`; saved sets need no server; refuses while a vote is open or a winner waits; answers within 3.5 s.
- `server/src/catalog.ts` (0.11.0): `TmdbCatalog` (search, movie, test, poster), the venue's own TMDB key
  (v3 `api_key` or v4 Bearer "eyJ…") in `secrets.tmdb` only, never sent to a page (`CatalogStatus.keySet`).
  - `settings.catalog { scope: library|both, region }`; routes `GET /catalog/search` (hides movies the library
    has, `sameMovie`), `PUT /catalog` (key tested on /configuration), `DELETE /catalog/key`.
  - `{ tmdbId }` in `/vote/options`, set items and `/tonight`: a manual (never playing) movie carrying
    `watch`. Catalog posters are signed `tmdb:/file.jpg` ids through the app. Tests: fake TMDB via the
    `tmdb` app option (`server/test/catalog.test.ts`).
  - The user's rule: anything found outside the library also says where it can be played.
- `server/src/scene.ts` (0.12.0, SDK 0.36.0): the TV page as a native scene for Rokus (`routes.scene`
  "/tv.json", `bg.sendScene`), built from the same `TvBoard` (`boardFor(req)` in app.ts, per TV by
  `bg.screen(req)`). Fixed text slots and a rect behind the leader (level-1 Roku apps skip columns,
  borders and corners); captions box at the bottom (`SCENE_CAPTIONS`); poster paths relative to the
  document. `sceneTick` in app.ts calls `bg.sceneChanged()` when the board's signature changes
  (checked every 2 s). Preview: mock box `/__bargames/scene-preview?url=/movies/tv.json`.
- Client (routes: player `/` guests, table `/tv` the TV screen, host `/staff`, admin `/admin`):
  - `pages/GuestPage.tsx`: public; what's on, tonight's list, the vote (`/api/public/*`);
  - `pages/StaffPage.tsx`: `useLayout` picks phone (mini bar + full remote), portrait (dock)
    or landscape (side panel); the vote sheet and tonight's list; styles in `app.css`;
  - `pages/AdminPage.tsx`: settings;
  - `pages/TvPage.tsx`: the TV screen (`routes.table` `/tv`), cast while a TV waits for a movie;
    reads `/api/public/board`. Which TV it is on comes only from `bg.screen(req)`, never the URL.
- To see a page: headless Edge works here (`msedge --headless=new --screenshot`, at least
  500 px wide); on the mock box, `/__bargames/staff?next=/staff` signs in.

## Platform contract (agreed with GameBroker 2026-11-21: box 0.27.0 / SDK 0.17.0; Venuebox apps box 0.28.0 / SDK 0.18.0)
- `playVideo(displayId, { url, mime, title, poster?, startAt? })`, `videoControl(…,
  "pause"|"resume"|"stop"|{ seek })`, `videoStatus` → `{ state, position?, duration?,
  message? }`.
- **Seek is absolute.** A Roku can't seek or start part-way (`canSeek` in player.ts).
- Reasons: offline, unsupported, not-allowed, error, needs-pairing (an Apple TV needs a
  second PIN in the box admin).
- `bg.tvs()[].video: { kind, model }`. Roku model = ECP number (3930X); Apple TV = pyatv
  model_str.
- SDK 0.18.0: `video.kind: "venuebox"` with `formats { containers, video, audio, maxHeight?, seek,
  passthrough?, ranges? }` (Jellyfin's lower-case names; "hls" in containers isn't a file
  container; ranges absent = SDR only, SDK 0.18.1).
  The profile is built from it (`profileFromFormats` in profiles.ts); `seek` decides
  `canSeek` (video.ts). Absent for Apple TVs and Rokus.
- Tracks (0.3.0): `TrackChoice { audioIndex?, subtitleIndex? }` (Jellyfin stream indexes).
  - Non-default audio or a subtitle means PlaybackInfo with **MediaSourceId** (without it,
    Jellyfin ignores the track indexes) and EnableDirectPlay false.
  - A chosen subtitle is burned in (its URL params are kept).
  - With none chosen, `withoutBurnedSubtitles` removes Jellyfin's own pick.
  - `Player.setTracks` restarts at the position; `tracksFor` carries the languages along a
    queue; `Session.busy` keeps the poller away while a stream starts.
- Native tracks (0.4.0, SDK 0.19.0, `formats.tracks`):
  - `playVideo.tracks` is built by `nativeTracks` (jellyfin.ts). Ids are "a<index>" and
    "s<index>" (shared/tracks.ts).
  - `index` is the place among tracks of that kind in the file (direct play only); in HLS,
    only the audio in the stream has index 0.
  - Text subtitles get a WebVTT url (`/Videos/{id}/{msid}/Subtitles/{i}/0/Stream.vtt`, which
    carries the key, so never log it).
  - `switchInPlace` tries `videoControl({audio}|{subtitle})` first. `pollOne` follows
    `status.audio/subtitle` and acts on `status.remote` (next/previous/tracks).
- Events: standard `video_started { tv, title }` / `video_stopped { tv }`.
- Box 0.57.0 (Movies 0.14.0): the Venuebox Roku app is `kind: "venuebox"`, model "roku · <TV model>" (`isRokuApp`).
  `rokuAppProfile` (profiles.ts): `codecLimits` H.264 1080p/10 Mbit/s, HEVC 2160p/40 Mbit/s (canDirectPlay and Jellyfin
  CodecProfiles with `Codec`); HLS in TS; no DTS/TrueHD/passthrough/.ts; `singleAudio` (a file with several audio
  tracks goes through the server). A cold start can take ~30 s inside playVideo: starts answer through `soon()`.
- SDK 0.18.2: `kind: "local"` (a screen on the box, mpv). `formats` wins whatever the kind
  (`profileFor`, `canSeek`).
- Vendored SDK 0.36.0 (Movies 0.12.0; scenes). SDK 0.33.0 (Movies 0.10.1): `adminLinks` "Pick a movie" has `autoOpen` (box 0.51.0 opens
  it in the same tab on the iPad that cast, when one TV was cast; else the button).
- Box 0.50.0 / SDK 0.32.0 (Movies 0.9.0): the box puts back what a TV showed before a video
  (venue setting "When a video ends"; 8 s grace, so the next play keeps the TV); Movies sends
  nothing, it only stops through `videoControl`. `adminLinks` `onCast` `/staff#tv={tv}`
  ("Pick a movie", id URL-encoded); `sceneActions` `x-vote-open`, `tv: "one"`. A cast page
  can't tell which Apple TV or Roku it is on yet: the TV screen stays venue-wide.
- Closing time (0.7.0, `server/src/closing.ts`): while `bg.venueOpen()` says open, its
  `closesAt` is remembered; the first check past it plus `settings.closeStop.minutes` calls
  `player.stopAll()` once. `known: false` limits nothing. The user asked for this.
- The box (0.34.0) stops a video with no progress for 2 h (5 h with no `position`). A
  "stopped" long after the picture last moved (`STALE_END_MS`) never starts the next in a
  queue; `IDLE_MS` ends our own session by the same rule (player.ts).
- The box's gateway gives every request 60 s: `READY_BUDGET_MS` (player.ts) keeps a play under it.
  An Apple TV's status may say "playing" with no `position` (the box's helper): the
  no-picture fallback only trusts TVs in `Player.reportsPosition`.
- Quality (0.6.0): `Quality` auto | original | 1080 | 720 (`Session.quality`, `shrink()` in
  player.ts caps the TV profile). `server/src/warm.ts` fetches the HLS part the TV will ask
  for first and times it (`Player` option `warm`); auto falls back to 1080p for burned-in
  subtitles on 4K, a slow conversion, or a TV that shows nothing (`fallBack`, once per item).
  The warm-up fetches the stream link: never log it.
- The user's rule: nothing plays on a TV by itself unless staff chose that. A vote's winner
  waits for staff by default (`autoPlay` is opt-in).
- `/api/public/state` adds `staff: true` when `bg.isStaff(req)`: the guest page then shows
  buttons to `/staff` and `/admin`. Never redirect staff away from it.
- Guests on the venue Wi-Fi all share one public address (`bg.clientIp`): never cap people per
  address in the venue; use `bg.gateway(req).access` ("venue-ip" / "local" = in the building).
- The public API (`/api/public/state`, `/api/public/vote`) must never carry a link, a key or
  the server's address: titles, progress and signed poster paths only. Installed on the venue box (0.1.1). **No live testing
  on the venue's TVs until the user says so.**

## Conventions
- npm workspaces (`shared`, `server`, `client`), TypeScript, Express 4, React 18 + Vite 5,
  Node 22, `node:test` via tsx.
- Image `ghcr.io/thezigpc/movies:<version>`. Bump `version` and the `image` tag together.
- Repo: https://github.com/thezigpc/venuebox-movies.
