// The TV screen (bargames.json routes.table "/tv"): what a TV shows while it waits for a movie.
// The box casts it like a game's TV view; when staff press play, the movie replaces it in the
// TV's own player. Nobody can touch it, so it shows everything at a glance, readable across a
// room: the vote live (with a QR code to vote), the winner waiting, tonight's list, what's on.
// Which TV it's on: only the box says (its screen header); unknown, it shows the whole venue.

import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { activeAnnouncement, basePath, tableMode, type TableModeController } from "@bargames/sdk/client";
import { clock, runtime, watchLine, type SetItem, type TvBoard } from "@movies/shared";
import { api, img } from "../api";
import { setSummary, setTitles } from "../sets";
import { useVenue } from "../useVenue";

const POLL_MS = 3000;

/** The guest page's address: where the QR code and the short address lead. */
function guestUrl(publicUrl: string | undefined): string {
  if (publicUrl) return publicUrl;
  return `${location.origin}${basePath()}/`;
}

function Qr({ url }: { url: string }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    let live = true;
    QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" })
      .then((s) => live && setSvg(s))
      .catch(() => live && setSvg(""));
    return () => {
      live = false;
    };
  }, [url]);
  return svg ? <div className="tv-qr-code" dangerouslySetInnerHTML={{ __html: svg }} /> : <div className="tv-qr-code" />;
}

const short = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

export function TvPage() {
  const venue = useVenue();
  const [board, setBoard] = useState<TvBoard | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const tm = useRef<TableModeController | null>(null);

  // Pointer hidden, screen kept awake, marked as a shared screen; the "Reconnecting…" strip.
  useEffect(() => {
    if (!venue) return;
    tm.current = tableMode(venue);
    return () => {
      tm.current?.stop();
      tm.current = null;
    };
  }, [venue]);

  useEffect(() => {
    let live = true;
    let failed = 0;
    const load = async () => {
      try {
        const b = await api.board();
        if (!live) return;
        setBoard(b);
        setLeft(b.vote?.open ? (b.vote.closesInSec ?? null) : null);
        if (failed) tm.current?.setState("connected");
        failed = 0;
      } catch {
        // Runs for hours: a blip shows the strip and it keeps trying.
        failed += 1;
        if (failed === 2) tm.current?.setState("reconnecting");
      }
    };
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  useEffect(() => {
    const t = setInterval(() => setLeft((x) => (x == null ? x : Math.max(0, x - 1))), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    document.title = board?.name ?? "Movies";
  }, [board?.name]);

  const url = guestUrl(venue?.game?.publicUrl);
  const vote = board?.vote ?? null;
  const voting = !!vote?.open;
  const note = activeAnnouncement(venue);
  const announcement = note && note.show !== "phones" ? note.text : null;

  return (
    <div className="tv">
      <header className="tv-head">
        <div className="tv-brand">
          {venue?.venue?.name ? <span className="tv-venue">{venue.venue.name}</span> : null}
          <span className="tv-name">{board?.name ?? "Movies"}</span>
        </div>
        {board?.here && <span className="tv-here">{board.here.name}</span>}
      </header>

      <main className="tv-main">
        {!board ? (
          <p className="tv-quiet">Loading…</p>
        ) : voting && vote ? (
          <VoteBoard board={board} left={left} />
        ) : board.upNext ? (
          <UpNext next={board.upNext} />
        ) : (
          <Tonight board={board} />
        )}
        <aside className="tv-side">
          <div className="tv-qr">
            <Qr url={url} />
            <span className="tv-qr-label">{voting ? "Scan to vote" : "See what's on"}</span>
            <span className="tv-qr-address">{short(url)}</span>
          </div>
          {board && board.playing.length > 0 && !voting && (
            <section className="tv-on">
              <h2>On now</h2>
              {board.playing.slice(0, 3).map((p, i) => (
                <div key={`${p.tv}-${i}`} className="tv-on-row">
                  <span className="tv-on-tv">{p.tv}</span>
                  <strong>{p.title}</strong>
                  {p.progress != null && (
                    <span className="tv-bar">
                      <span style={{ width: `${Math.round(p.progress * 100)}%` }} />
                    </span>
                  )}
                </div>
              ))}
            </section>
          )}
        </aside>
      </main>

      {announcement && <footer className="tv-announce">{announcement}</footer>}
    </div>
  );
}

function VoteBoard({ board, left }: { board: TvBoard; left: number | null }) {
  const vote = board.vote!;
  const most = Math.max(1, ...vote.options.map((o) => o.votes));
  const lead = vote.options.reduce((a, o) => (o.votes > a ? o.votes : a), 0);
  return (
    <section className="tv-vote">
      <div className="tv-title-row">
        <h1>Vote for the next movie</h1>
        <span className="tv-closes">
          {left != null ? `Closes in ${clock(left)}` : vote.closes === "movie-end" ? "Closes when this movie ends" : "Open now"}
        </span>
      </div>
      <p className="tv-sub">
        {vote.total === 1 ? "1 vote so far" : `${vote.total} votes so far`}
        {!board.voteHere && vote.tvName ? ` · the winner plays on ${vote.tvName}` : ""}
      </p>
      <div className={`tv-options n${Math.min(vote.options.length, 8)}`}>
        {vote.options.slice(0, 8).map((o) => (
          <div key={o.itemId} className={`tv-option${o.items ? " is-set" : ""}${!o.items && o.watch ? " has-watch" : ""}${o.votes > 0 && o.votes === lead ? " lead" : ""}`}>
            {o.items ? <PosterStrip items={o.items} /> : o.poster ? <img src={img(o.poster)} alt="" /> : <span className="tv-poster-blank">{o.title}</span>}
            <span className="tv-option-title">{o.title}</span>
            <span className="tv-option-meta">
              {o.items ? setSummary(o.items) : [o.year, o.runtimeSec ? runtime(o.runtimeSec) : null].filter(Boolean).join(" · ")}
            </span>
            {o.items && <span className="tv-option-list">{setTitles(o.items)}</span>}
            {!o.items && o.watch && <span className="tv-option-list">{watchLine(o.watch, 2)}</span>}
            <span className="tv-bar big">
              <span style={{ width: `${Math.round((o.votes / most) * 100)}%` }} />
            </span>
            <span className="tv-votes">{o.votes === 1 ? "1 vote" : `${o.votes} votes`}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** A set's first posters side by side, in the space a single movie's poster takes. */
function PosterStrip({ items }: { items: SetItem[] }) {
  return (
    <span className="tv-strip">
      {items.slice(0, 4).map((i, at) => (i.poster ? <img key={at} src={img(i.poster)} alt="" /> : <span key={at} className="tv-poster-blank">{i.title.slice(0, 1)}</span>))}
    </span>
  );
}

/** Tonight's list has room for where to watch (a catalog movie) up to this many entries. */
const TONIGHT_WATCH_ROOM = 4;

/** The most titles "Up next" lists before it says how many more. */
const NEXT_TITLES = 7;

function UpNext({ next }: { next: NonNullable<TvBoard["upNext"]> }) {
  return (
    <section className="tv-next">
      {next.poster ? <img className="tv-next-poster" src={img(next.poster)} alt="" /> : <span className="tv-next-poster tv-poster-blank">{next.title}</span>}
      <div className="tv-next-text">
        <span className="tv-kicker">Up next</span>
        <h1>{next.title}</h1>
        {next.items && (
          <ol className="tv-next-list">
            {next.items.slice(0, next.items.length > NEXT_TITLES ? NEXT_TITLES - 1 : NEXT_TITLES).map((t, i) => (
              <li key={`${t}-${i}`}>
                {i + 1}. {t}
              </li>
            ))}
            {next.items.length > NEXT_TITLES && <li className="more">and {next.items.length - NEXT_TITLES + 1} more</li>}
          </ol>
        )}
        <p className="tv-sub">
          The vote picked it{next.votes ? ` with ${next.votes === 1 ? "1 vote" : `${next.votes} votes`}` : ""}.
          {next.tvName ? ` It plays on ${next.tvName}.` : ""}
        </p>
        <p className="tv-soon">Starting soon</p>
      </div>
    </section>
  );
}

function Tonight({ board }: { board: TvBoard }) {
  const onNow = board.tonight.filter((e) => e.onNow);
  const later = board.tonight.filter((e) => !e.onNow);
  if (!board.tonight.length) {
    return (
      <section className="tv-idle">
        <span className="tv-kicker">Movie night</span>
        <h1>The next movie starts soon</h1>
        <p className="tv-sub">Scan the code to see what's on and to vote when a vote opens.</p>
      </section>
    );
  }
  const shown = [...onNow, ...later].slice(0, 7);
  const room = shown.length <= TONIGHT_WATCH_ROOM;
  return (
    <section className="tv-tonight">
      <span className="tv-kicker">Tonight</span>
      <ul>
        {shown.map((e) => (
          <li key={e.id} className={e.onNow ? "now" : ""}>
            <div className="tv-tonight-title">
              <strong>{e.title}</strong>
              {room && e.watch && <div className="tv-tonight-watch">{watchLine(e.watch, 2)}</div>}
            </div>
            <span>{e.onNow ? "On now" : (e.when ?? "")}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
