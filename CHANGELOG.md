# Changelog

## 0.14.1 (2026-12-26)
From the first Roku test (Right TV):
- When the server can't get a stream ready (the first try took the whole 48 s; the second was ready in
  5 s), Movies asks once more, with 40 s more, before telling staff it didn't start. Staff are answered
  at once anyway; the remote shows "Starting…" meanwhile.
- Stop while a movie is still starting calls the start off: it never goes to the TV afterwards. The TV is
  only told to stop when it says something is playing or paused (a stop to a Roku showing nothing pressed
  Home, closing the Roku app).

## 0.14.0 (2026-12-26)
- Roku TVs with the Venuebox Roku app (box 0.57.0: `video.kind` "venuebox", model "roku · …") get their own
  profile, "Venuebox Roku app", from what the app reports, with what a Roku's player can't do taken out:
  - H.264 only to 1080p and 10 Mbit/s, HEVC to 2160p and 40 Mbit/s (a 4K H.264 file never goes as it is),
    in our check and in the codec profiles Jellyfin gets (they cap its conversion too);
  - the server's HLS always in TS segments, also for HEVC (Roku's player doesn't take fMP4 with audio
    and video together);
  - no DTS or TrueHD, no passthrough, no bare .ts file;
  - one audio track: the Roku picks a file's audio by the TV's language, not the file's default, so a
    file with more than one audio track goes through the server (a remux when the codecs fit) with the
    chosen track only. Subtitles are burned in, as on other TVs that don't switch tracks themselves.
  Untested on a real Roku yet.
- Starting a vote's winner ("Play now") answers within 6 s like any other start, the rest in the
  background: a Roku app that has to open first can take 30 s more.
- Fix: a movie added with "+ Queue" kept no audio or subtitle choice. The tracks picked on the sheet now go
  with it (a waiting queue or one behind a movie playing) and apply when it starts; its languages carry on
  to what follows, as before.
- The queue list shows a movie's picked tracks under it, where they differ from the file's defaults:
  "French audio · Spanish subtitles".

## 0.13.5 (2026-12-25)
- Fix, the rest of 0.13.4: the default audio came from two places. The sheet used the item's, but a
  play used PlaybackInfo's, which can be the Jellyfin user's remembered track (the commentary). Now
  the default is the track the file marks as default (never a commentary) in both, and the staff page
  always sends the audio track it shows.

## 0.13.4 (2026-12-25)
- Fix: a movie the server converts (an MKV on an Apple TV) played the server's own audio pick, such as a
  commentary track Jellyfin remembered, when staff kept the default. The audio is now always named
  to Jellyfin when it converts: staff's pick, or the default shown on the sheet. Logged if the server
  takes another one anyway.

## 0.13.3 (2026-12-25)
- The selected TV's queue sits at the top of the movies page, always: empty (how to add one), lined up
  (Start the queue) or playing (Skip to next). It left the remote.
- Playing tonight: "+ Queue" on each movie from the library and "Queue all on <TV>" put them in the
  selected TV's queue, in order. The library id stays on the server; guests and the TV never get it.
- Play, Start the queue and Skip answer staff within 6 s and finish in the background: a slow start (the
  server converting, the box closing a cast) can no longer be cut off on the way (the iPad saw a bare 502).
  The remote shows "Starting…" with the title, then the movie, or why it didn't start (kept 2 minutes).
- Logged: a start (and Start the queue), how long the server took to have it ready and the box took to
  play it, a start that failed and why, removing or moving a queued movie.

## 0.13.2 (2026-12-24)
- The movie sheet's buttons, tidied: **Play** and **+ Queue** side by side, "Start over from the
  beginning" as a link under Resume, and "Add to a vote" as a quieter full-width button. On a
  phone, Play drops "on <TV>" (the TV is picked just above).

## 0.13.1 (2026-12-24)
- **Build a queue before anything plays.** On a TV with nothing on, "Add to the queue" lines movies
  up instead of playing; the remote shows "Queue · N ready" with **Start the queue** (reorder or
  remove first). Playing a movie on that TV puts it first and the queue after it. Waiting queues
  are cleared at closing time. Kept in memory: a restart of the app forgets them.

## 0.13.0 (2026-12-24)
- **A queue for each TV.** In a movie's sheet, "Add to the queue on <TV>" puts it after what's
  playing (a series adds its episodes from the next one up; a collection, its movies). A TV with
  nothing on plays it straight away. The remote shows "Queue · N waiting" with **Skip to next**;
  open it to see what's coming, move one up to play next, or take one out. The queue plays on by
  itself only through what staff put in it. Up to 200 waiting per TV.

## 0.12.0 (2026-12-24)
- **The TV page on a Roku** (SDK 0.36.0, box 0.56.0): Movies' TV page as a native scene
  (`routes.scene` "/tv.json") the Venuebox Roku app draws itself. It shows the vote (1 to 8
  options with posters, set strips, where to watch, vote bars, the leader framed, the countdown),
  the winner waiting, tonight's list (pages of seven), "On now" with moving progress bars, and
  the scan code. A Roku showing it knows which TV it is on. It redraws within 2 s of any change;
  the countdown and bars run on the TV. Works on today's Roku app (square corners) and rounds
  corners on newer ones.
- Posters from Jellyfin are always JPEG (a Roku can't draw WebP).

## 0.11.1 (2026-12-17)
- Staff who cast Movies to a TV that can't play movies from the box (a Roku, the Vizio) and land on
  "Pick a movie" are told so, and which TV a movie would play on, instead of Movies quietly
  switching to another TV.
- A TV refusing a video is logged (TV, title, reason; never the link), so the next report can be traced.

## 0.11.0 (2026-12-07)
- **Search beyond the library with your own TMDB key**, and see where each movie is streaming,
  free, rentable or for sale in your country (TMDB's data, from JustWatch; credited where it
  shows).
- Catalog movies go in the guest vote, sets and tonight's list as named movies: they don't play
  from here, staff put them on. Guests see where to watch them, on the guest page and the TV
  screen.
- Settings: a "Movie search (TMDB)" section for the key (tested before it's kept, never shown
  again), "Library only" or "Library + catalog", and the country.
- With the catalog on, staff can search even with no media server set up.
- TMDB's free key is for personal use; venues need TMDB's commercial terms.
- Without a key, everything works as before.

## 0.10.2 (2026-12-05)
- **Search the library** next to typing a name, in the guest vote and in tonight's list (the set
  builder had it already). In the vote, "Add all" on a collection adds it as one set. Tonight's
  entries from the library show their year and poster; guests still get titles and posters only.
- Works with no API keys: it searches the media server.

## 0.10.1 (2026-12-05)
- SDK 0.33.0 (box 0.51.0). After staff cast Movies to one TV, the iPad that cast opens the
  staff page for that TV by itself ("Pick a movie" is now `autoOpen`). Casting to several TVs,
  or an older box, shows the button as before.

## 0.10.0 (2026-12-05)
- **Sets of movies in the guest vote.** Staff build a set (a name and its movies, in order),
  and guests vote for it as one choice.
  - Movies come from the media server (a whole collection can be added at once) or are typed
    in. If the set wins and staff start it, the media server's movies play one after another,
    in order. Typed-in ones are named, for staff to put on.
  - Sets can be reordered and saved for another night.
  - With no media server, a set of typed titles works too: it's voted on and announced.
  - We suggest 6 movies at most; there's no limit short of 50.
- **The "Open a movie vote" scene step can put up saved sets** picked at random (new "sets"
  argument). With enough of them, it works with no media server.

## 0.9.0 (2026-12-04)
- SDK 0.32.0 (box 0.50.0).
- **A scene step, "Open a movie vote".** Staff put it in a box scene and set how many movies
  (2 to 6), the minutes until the vote closes (0: staff close it), and whether the winner
  starts by itself (off unless staff turn it on). It takes one TV.
  - The movies staff already lined up stay, topped up with random ones from the library,
    unwatched first.
  - It leaves an open vote, or a winner still waiting, as it is, and says so in the scene's
    run list.
- **"Pick a movie"** is offered in the box admin right after staff cast Movies to a TV, and
  opens the staff page on that TV.
- After a movie, the box puts back what the TV showed before (the venue's choice), so the TV
  screen returns by itself when it was cast. Movies sends nothing for that.

## 0.8.0 (2026-12-04)
- **A TV screen for the wait.** Staff can cast it to a TV while it waits for a movie (the
  box's TV view, `routes.table` "/tv").
  - It shows the live vote (posters, vote counts, countdown, a QR code to the guest page),
    the winner waiting ("Up next"), tonight's list and what's on the other TVs.
  - When staff press play, the movie replaces it in the TV's own player.
  - For now it shows the whole venue. Per-TV content comes when the box can tell a cast page
    which TV it's on.
- SDK 0.31.0.

## 0.7.0 (2026-11-29)
- **Movies stop after closing time.** SDK 0.24.0 (box 0.35.0) brings the venue's business
  hours. Whatever is still on a TV a while after the venue closes is stopped, with its
  resume point kept, so a movie isn't left paused all night.
  - Settings → Closing time: on or off, and how long after closing (at closing time up to
    4 hours after; 1 hour to begin with).
  - It follows tonight's hours, special dates and "close 2 h later" included.
  - It happens once a night: a movie staff start after that isn't stopped.
  - With no business hours set, or on an older box, nothing is stopped; the settings page
    says so.

## 0.6.2 (2026-11-29)
- **A video left on is let go.** The box (0.34.0) stops a TV whose video made no progress
  for 2 hours (5 hours for a TV that doesn't say where it is). Movies now:
  - starts nothing after such a stop: a "stopped" more than 10 minutes after the picture
    last moved is not a movie ending, so the next episode doesn't begin by itself hours
    later (before, a series paused in the credits would have gone on);
  - ends its own session by the same rule 10 minutes after the box would (for older boxes):
    it stops the TV, keeps the resume point and frees the server's conversion.
- A media server that is away no longer fills the log: a failed progress report is logged
  once, then every 30th time.

## 0.6.1 (2026-11-27)
- The "playing for a minute with no place in the movie" fallback now only applies to a TV
  that has reported its place at least once since the app started. A player that never
  reports one (to be checked on the Apple TV) is no longer restarted at 1080p for it; an
  error from the TV still falls back.
- A log line per play says how many seconds the TV took to report its place.
- Getting a stream ready is held to 48 s in all, so staff get an answer in words before the
  box's gateway gives up on the request (60 s).

## 0.6.0 (2026-11-27)
- **Picture quality.** Staff pick Auto, Original, 1080p or 720p before a movie starts (the
  details sheet) and change it while it plays (the remote; the stream starts again at the
  same spot). The choice stays for the rest of a series or collection.
- **Auto falls back to 1080p** when 4K can't work:
  - subtitles burned into a 4K picture (the server converts the whole picture, too slowly
    at 4K) are made at 1080p from the start;
  - a conversion the server can't keep up with (timed before the TV gets it);
  - a TV that reports an error on the 4K stream, or says "playing" for a minute with no
    place in the movie (an Apple TV's "no" sign). Tried once, then it's an error.
  - Original never falls back.
- **The stream is started on the server before the TV is handed it.** The app fetches the
  part the TV will ask for first, so the TV doesn't wait through a slow start (about 20 s
  for burned-in subtitles on a big file), and a stream the server can't make is reported to
  staff in words instead of an error on the TV.
- Fix: the "no TVs" text no longer names Rokus (the box doesn't offer them for video until
  there's a Venuebox Roku channel).

## 0.5.3 (2026-11-21)
- A vote's winner no longer starts by itself unless staff ask for it. By default, when a vote
  closes, staff see the full result and press "Play it" (or clear it). "Start the winner by
  itself" is a tick box when opening a vote, off by default.
- Guests are told "The staff will put it on" instead of "Up next".

## 0.5.2 (2026-11-21)
- Staff who open the app land on the guest page (the app's main address). When the box
  vouches for them, that page now shows "Staff controls" (to `/staff`, no password) and
  "Settings". Guests don't see it; their footer link reads "Staff sign-in".

## 0.5.1 (2026-11-21)
- Fix: the guest vote's cap of 6 voters per network address would have blocked most of the
  room, because everyone on the venue's Wi-Fi arrives from the venue's one address. In the
  building (the box's `access` is "venue-ip" or "local") there's no cap on people, only a
  limit of 30 new voters a minute to stop a script. From outside the venue the cap stays.

## 0.5.0 (2026-11-21)
- **A new staff page**, at `/staff` (routes.host), laid out per device:
  - phone: the list, a mini player bar, and a full-screen remote;
  - iPad portrait: a dock at the bottom with the TVs and the remote;
  - iPad landscape: a side panel with the TVs, the remote and the vote.
  - The remote has a scrubber, ±30 s, audio and subtitles, and stop. It starts on the TV
    that's playing.
  - "Carry on watching" lists part-watched movies.
  - Links into the page: `#remote`, `#vote`, `#item=<id>`, `#tv=<id>`.
- **A guest page**, at `/` (routes.player, no sign-in): what's on each TV, tonight's list,
  and the vote. It shows titles and progress only: never a link or the server.
- **Guest vote.** Staff put up to 8 movies in a vote, from the library or typed in.
  - It closes after a set time, when the TV's movie ends, or when staff close it.
  - The winner starts by itself when the TV is free, or waits for "Play now".
  - One vote per browser, changeable; at most 6 voters per network address (changed in
    0.5.1).
  - Kept in memory: an app restart ends a vote.
- **Works with no media server.** Staff type a "Playing tonight" list for guests, and typed
  movies can go in a vote. A typed winner is announced for staff to put on.
- Fix: a refused vote action now says why, not "Bad request."

## 0.4.0 (2026-11-21)
- SDK 0.19.0 (box 0.29.0): **players that switch tracks themselves** (`formats.tracks`:
  screens on the box now, the Venuebox apps as they update).
  - A file they can play as it is goes as it is, with every audio track and subtitle
    listed, even with another audio track or subtitles chosen. No repackaging and no
    burning in.
  - Text subtitles (SRT, ASS…) go as a WebVTT side file, also on a converted stream. Only a
    picture subtitle (PGS, DVD) on a converted stream is still burned in.
  - Switching while playing happens on the TV, with no new stream. If the player can't (the
    track isn't in its stream, or a burned-in subtitle has to go), the stream starts again
    as before.
  - **The TV's own remote:** audio and subtitle changes made on the TV show on the iPad and
    carry on to the next episode. "Next" and "previous" move through a series or a
    collection. A track the player can't switch to starts a new stream with it.
  - The status is read about every 2 s while something plays.
- Apple TVs and Rokus work as in 0.3.0.

## 0.3.0 (2026-11-21)
- **Audio track and subtitles**, picked before a movie starts (the details sheet) and changed
  while it plays (the dock: "Audio & subtitles").
  - The default audio track and no subtitles play as before: the file as it is when the TV
    can play it.
  - Another audio track: the server repackages the movie with it. The picture is copied.
  - Subtitles: burned into the picture. That's the server's heaviest work, and the page
    warns, more strongly on a 4K movie.
  - Changing while playing starts the stream again a few seconds back from where it was. A
    TV that can't start part-way (a Roku) starts over, and the page says so first.
  - A series or a collection keeps the chosen languages on the next items, using each file's
    own tracks.
- Jellyfin only honours track choices when the request names the file (MediaSourceId). Movies
  now sends it.
- Fix: the status poll could drop a TV's session while a stream was starting. The TV kept
  playing, but Movies lost track of it.

## 0.2.2 (2026-11-21)
- SDK 0.18.2 (box 0.28.2): a screen plugged into the box (`video.kind: "local"`, played
  by mpv) plays movies.
- Any TV that reports `formats` gets its profile from them, whatever its kind. Skip and
  resume follow its `seek`.
- Settings names it: "Venuebox app", "Screen on the box", or "Its own player".

## 0.2.1 (2026-11-21)
- SDK 0.18.1 (box 0.28.1): a Venuebox app's `formats.ranges` decides HDR.
  - "sdr" "hdr10" "hdr10plus" "hlg" "dovi" map to Jellyfin's ranges.
  - With no ranges listed, SDR only: HDR isn't guessed from 4K + HEVC any more, and the
    server tone-maps HDR files.

## 0.2.0 (2026-11-21)
- **Venuebox apps** (SDK 0.18.0, box 0.28.0): Android/Google TV and PC players.
  - A TV with `video.kind: "venuebox"` gets a profile built from the formats it reports.
  - It gets a direct link when the file fits; otherwise the server's HLS, in HEVC (fMP4) if
    the TV lists it, else H.264 (TS).
  - Skip and resume follow its `seek`.
  - "Venuebox app" isn't offered as a profile to pick by hand.
- **Fix: no more burned-in subtitles.**
  - Jellyfin used to pick the user's default subtitle track by itself. For a converted
    stream, it burned that track into the picture: a full video transcode, and subtitles
    nobody asked for.
  - A file with a default subtitle (often PGS) was also never sent as it is, on any TV.
  - Now the usual subtitle formats are declared as embedded, and the burn-in settings are
    removed from converted links. An MKV on an Apple TV is a plain remux again.
- The server's reasons for converting are read from the link too (Jellyfin 10.9+).
- Settings shows each TV's own maximum bitrate and height from the server, so a Venuebox
  TV shows its real limits.
- Dev fake TVs gain `fake-venuebox`, a 4K HEVC player that can seek.

## 0.1.1 (2026-11-21)
- SDK 0.17.0 (box 0.27.0): the box's video calls are now typed SDK calls
  (`bg.playVideo` / `videoControl` / `videoStatus`), with no run-time detection or casts.
- A box older than 0.27.0 lists no video TVs. The pages say that Movies needs box 0.27.0.
- Tested on the SDK 0.17.0 mock box's video TVs:
  - Roku 3930X: no seek or resume point, and the page says so;
  - Apple TV 4K: pause and absolute seek;
  - `video_started` / `video_stopped` accepted as standard events.

## 0.1.0 (2026-11-21)
- First release: a Jellyfin source, TV profiles, the staff picker with its TV dock, and
  settings (server address, certificate pin, limited-user sign-in, per-TV caps).
- Media provider commands; stream links never logged.
