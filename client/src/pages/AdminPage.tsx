// Settings (bargames.json routes.admin "/admin"): the media server's address, its certificate,
// the sign-in as the venue's limited user, and per-TV playback settings.

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { BoxAdminLink, VenueAnnouncement } from "@bargames/gamekit/client";
import { bgUrl } from "@bargames/sdk/client";
import { normaliseServerUrl, PICKABLE_PROFILE_IDS, TV_PROFILES, WATCH_CREDIT, type AdminState, type TestResult, type TvInfo } from "@movies/shared";
import { api, ApiError } from "../api";
import { AuthGate, useStaffAuth } from "../components/Auth";
import { useVenue } from "../useVenue";

type Notify = (text: string, error?: boolean) => void;

function ServerCard({ state, reload, notify }: { state: AdminState; reload: () => Promise<void>; notify: Notify }) {
  const s = state.server;
  const [url, setUrl] = useState(s.url ?? "");
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<TestResult | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const preview = url.trim() ? normaliseServerUrl(url) : null;

  const run = async (fn: () => Promise<{ test: TestResult; notes?: string[] }>) => {
    setBusy(true);
    try {
      const r = await fn();
      setTest(r.test);
      setNotes(r.notes ?? []);
      await reload();
    } catch (err) {
      notify(err instanceof Error ? err.message : "That didn't work.", true);
    } finally {
      setBusy(false);
    }
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const r = await api.setServer(url);
      setUrl(r.server.url ?? url);
      return r;
    });
  };

  return (
    <section className="card">
      <h2>Media server</h2>
      <p className="muted">The venue's Jellyfin server. It can be anywhere on the internet: the TVs stream straight from it, so it must let in the bar's internet address.</p>
      <form onSubmit={save} className="row-form">
        <label className="grow">
          Server address
          <input type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="https://media.example.org:8920/jellyfin" value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
        <button className="primary" disabled={busy || !url.trim()}>
          Save and test
        </button>
        {s.url && (
          <button type="button" disabled={busy} onClick={() => void run(api.testServer)}>
            Test connection
          </button>
        )}
      </form>
      <p className="muted small">The full address: http:// or https://, the server name, the port and any path, e.g. http://host:8096 or https://host:8920/jellyfin. Jellyfin's usual ports are 8096 (http) and 8920 (https), but use whatever yours is.</p>
      {preview && !preview.ok && <p className="error">{preview.error}</p>}
      {preview?.ok && preview.notes.length > 0 && url.trim() !== s.url && <p className="muted small">{preview.notes.join(" ")}</p>}
      {notes.length > 0 && <p className="muted small">{notes.join(" ")}</p>}

      {test && (test.ok ? <p className="ok-line">✓ Connected: {test.serverName} (Jellyfin {test.version})</p> : <p className="error">{test.error}</p>)}
      {!test && s.url && s.serverName && <p className="ok-line">Last test: {s.serverName} (Jellyfin {s.version})</p>}
      {s.problem && <p className="error">{s.problem}</p>}

      {s.insecure && s.url && (
        <div className="warn">
          <strong>This address is http.</strong> The token in every link crosses the internet unencrypted. Use https if you can.
        </div>
      )}

      {test?.cert && (
        <div className="warn">
          <strong>{test.cert.reason}</strong>
          <p>
            If this is your own server's self-signed certificate, you can trust exactly this one. Check the fingerprint matches the one on your server before you do:
          </p>
          <code className="fp">{test.cert.fingerprint}</code>
          <p className="small muted">
            {test.cert.subject && <>Issued to {test.cert.subject}. </>}
            {test.cert.issuer && <>Issued by {test.cert.issuer}. </>}
            {test.cert.validTo && <>Valid until {test.cert.validTo}.</>}
          </p>
          <p>
            <strong>The TVs must trust the certificate too, and an Apple TV or Roku won't accept a self-signed one.</strong> Trusting it here lets this app browse the server, but the
            TVs' video links would still fail. With a self-signed certificate, use the server's http address for the stream (and accept the http warning), or get a real certificate (for
            example a free Let's Encrypt one).
          </p>
          <button className="primary" disabled={busy} onClick={() => void run(() => api.trust(test.cert!.fingerprint))}>
            Trust this certificate
          </button>
        </div>
      )}
      {s.pinned && (
        <div className="warn">
          <strong>Trusting one self-signed certificate.</strong> Fingerprint <code className="fp">{s.pinned}</code>
          <p className="small">The TVs can't use a self-signed certificate: their links will fail unless they reach the server another way.</p>
          <button disabled={busy} onClick={() => void run(async () => (await api.untrust(), { test: { ok: true } }))}>
            Stop trusting it
          </button>
        </div>
      )}
    </section>
  );
}

function SignInCard({ state, reload, notify }: { state: AdminState; reload: () => Promise<void>; notify: Notify }) {
  const s = state.server;
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.signIn(username, password);
      setPassword("");
      notify("Signed in.");
      await reload();
    } catch (err) {
      notify(err instanceof Error ? err.message : "That didn't work.", true);
    } finally {
      setBusy(false);
    }
  };
  const signOut = async () => {
    await api.signOut().catch(() => undefined);
    await reload();
  };
  return (
    <section className="card">
      <h2>Sign in to Jellyfin</h2>
      <p>
        <strong>Create a user that can only see the movie library. Its key is what the TVs' links carry.</strong> Anyone who sees a link (on the TV, on the network) could use that key, so
        give the user nothing else: not an admin, only the libraries you want on the TVs, with video playback and transcoding allowed.
      </p>
      {s.signedIn ? (
        <>
          <p className="ok-line">✓ Signed in as {s.userName}.</p>
          {s.userIsAdmin && (
            <div className="warn">
              <strong>This user is a Jellyfin administrator.</strong> Its key, in every TV link, could change the whole server. Make a limited user and sign in with that instead.
            </div>
          )}
          <button onClick={() => void signOut()}>Sign out</button>
        </>
      ) : (
        <form onSubmit={submit} className="row-form">
          <label>
            Jellyfin user
            <input autoCapitalize="none" autoCorrect="off" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} required />
          </label>
          <label>
            Password
            <input type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <button className="primary" disabled={busy || !username || !s.url}>
            Sign in
          </button>
        </form>
      )}
      <p className="muted small">The password is used once to sign in and isn't kept: only the server's access token is stored, on this box.</p>
    </section>
  );
}

function TvRow({ tv, notify, reload }: { tv: TvInfo; notify: Notify; reload: () => Promise<void> }) {
  const [cap, setCap] = useState(tv.capMbps == null ? "" : String(tv.capMbps));
  useEffect(() => setCap(tv.capMbps == null ? "" : String(tv.capMbps)), [tv.capMbps]);
  const save = async (patch: Record<string, unknown>) => {
    try {
      await api.saveTv(tv.displayId, patch);
      await reload();
    } catch (err) {
      notify(err instanceof Error ? err.message : "That didn't save.", true);
    }
  };
  const max = tv.maxMbps;
  return (
    <tr>
      <td>
        <strong>{tv.name}</strong>
        <div className="muted small">{[tv.kind, tv.model, tv.online ? "" : "offline"].filter(Boolean).join(" · ")}</div>
      </td>
      <td>
        <select value={tv.profileAuto ? "auto" : tv.profile} onChange={(e) => void save({ profile: e.target.value })}>
          <option value="auto">Automatic ({tv.profileAuto ? tv.profileLabel : "from the TV"})</option>
          {PICKABLE_PROFILE_IDS.map((p) => (
            <option key={p} value={p}>
              {TV_PROFILES[p].label}
            </option>
          ))}
        </select>
      </td>
      <td>
        <input className="num" type="number" inputMode="decimal" min={1} max={200} placeholder={`${max}`} value={cap} onChange={(e) => setCap(e.target.value)} onBlur={() => cap !== (tv.capMbps == null ? "" : String(tv.capMbps)) && void save({ capMbps: cap === "" ? null : Number(cap) })} />{" "}
        <span className="muted small">Mbit/s</span>
      </td>
      <td>
        {tv.maxHeight > 1080 ? (
          <label className="check">
            <input type="checkbox" checked={tv.allow4k} onChange={(e) => void save({ allow4k: e.target.checked })} /> Allow 4K
          </label>
        ) : (
          <span className="muted small">1080p</span>
        )}
      </td>
    </tr>
  );
}

function TvsCard({ state, notify, reload }: { state: AdminState; notify: Notify; reload: () => Promise<void> }) {
  return (
    <section className="card">
      <h2>TVs</h2>
      <p className="muted">
        What each TV can play decides whether it gets the file as it is (full quality, original sound) or the server's converted stream. The bitrate cap keeps a TV under what the
        server's upload and the bar's internet can carry; leave it empty for the TV's own maximum. 4K off holds a 4K TV to 1080p.
      </p>
      {state.video.problem === "standalone" && <p className="muted">Not on a Bar Games box: there are no TVs to set up.</p>}
      {state.video.problem === "box-too-old" && <p className="muted">This box can't hand videos to TVs yet (it needs a box update).</p>}
      {!state.video.problem && !state.tvs.length && <p className="muted">The box has no TVs that can play videos. Movies plays on Apple TVs, Venuebox apps and a screen plugged into the box.</p>}
      {state.tvs.length > 0 && (
        <div className="table-wrap">
          <table className="tvs">
            <thead>
              <tr>
                <th>TV</th>
                <th>Type</th>
                <th>Bitrate cap</th>
                <th>4K</th>
              </tr>
            </thead>
            <tbody>
              {state.tvs.map((t) => (
                <TvRow key={t.displayId} tv={t} notify={notify} reload={reload} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const CLOSE_WAITS: [number, string][] = [
  [0, "At closing time"],
  [15, "15 minutes after closing"],
  [30, "30 minutes after closing"],
  [60, "1 hour after closing"],
  [90, "1½ hours after closing"],
  [120, "2 hours after closing"],
  [180, "3 hours after closing"],
  [240, "4 hours after closing"],
];

/** Closing time: stop what's still on the TVs a while after the venue closes. */
function ClosingCard({ state, notify, reload }: { state: AdminState; notify: Notify; reload: () => Promise<void> }) {
  const { closeStop, hours } = state.settings;
  const [busy, setBusy] = useState(false);
  const save = async (next: { on: boolean; minutes: number }) => {
    setBusy(true);
    try {
      await api.saveSettings({ closeStop: next });
      await reload();
      notify("Saved.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "That didn't save.", true);
    } finally {
      setBusy(false);
    }
  };
  const waits = CLOSE_WAITS.some(([m]) => m === closeStop.minutes) ? CLOSE_WAITS : [...CLOSE_WAITS, [closeStop.minutes, `${closeStop.minutes} minutes after closing`] as [number, string]];
  return (
    <section className="card">
      <h2>Closing time</h2>
      <p className="muted">
        A movie still on a TV after the venue closes is stopped, so nothing sits paused all night. Its place is kept, so it can be picked up again. A movie staff start after that
        isn't stopped.
      </p>
      <label className="check">
        <input type="checkbox" checked={closeStop.on} disabled={busy} onChange={(e) => void save({ ...closeStop, on: e.target.checked })} /> Stop movies after closing time
      </label>
      {closeStop.on && (
        <label className="mv-field">
          <span className="mv-field-label">When</span>
          <select value={closeStop.minutes} disabled={busy} onChange={(e) => void save({ ...closeStop, minutes: Number(e.target.value) })}>
            {waits.map(([m, words]) => (
              <option key={m} value={m}>
                {words}
              </option>
            ))}
          </select>
        </label>
      )}
      {closeStop.on && hours.known && hours.stopsAt && <p className="muted small">Tonight: movies stop at {new Date(hours.stopsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.</p>}
      {closeStop.on && !hours.known && (
        <p className="muted small">
          {hours.why === "not-set"
            ? "The venue's business hours aren't set yet, so nothing is stopped. Set them in the box admin: Venue → Business hours."
            : hours.why === "no-timezone"
              ? "The venue's time zone isn't set in the box admin, so nothing is stopped."
              : "This needs a box that keeps business hours (box 0.35.0 or newer). Until then nothing is stopped at closing time."}
        </p>
      )}
    </section>
  );
}

/** Movie search beyond the library (TMDB) with the venue's own key, and the where-to-watch country. */
function CatalogCard({ state, notify, reload }: { state: AdminState; notify: Notify; reload: () => Promise<void> }) {
  const c = state.catalog;
  const [key, setKey] = useState("");
  const [keyError, setKeyError] = useState<string | null>(null);
  const [region, setRegion] = useState(c.region);
  const [busy, setBusy] = useState(false);
  useEffect(() => setRegion(c.region), [c.region]);
  const run = async (fn: () => Promise<unknown>, done?: string): Promise<boolean> => {
    setBusy(true);
    try {
      await fn();
      await reload();
      if (done) notify(done);
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : "That didn't save.", true);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const saveKey = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setKeyError(null);
    try {
      await api.catalogSave({ key: key.trim() });
      setKey("");
      await reload();
      notify("Key saved.");
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : "That key didn't save.");
    } finally {
      setBusy(false);
    }
  };
  const removeKey = () => {
    if (!window.confirm("Remove the TMDB key? Staff search goes back to the library only.")) return;
    void run(api.catalogRemoveKey, "Key removed.");
  };
  const saveRegion = () => {
    const r = region.trim().toUpperCase();
    if (r === c.region) return void setRegion(c.region);
    void run(() => api.catalogSave({ region: r }), "Saved.").then((ok) => void (!ok && setRegion(c.region)));
  };
  const saveScope = (scope: "library" | "both") => void run(() => api.catalogSave({ scope }), "Saved.");
  return (
    <section className="card">
      <h2>Movie search (TMDB)</h2>
      <p className="muted">
        Search every movie, not just your library, and see where each one is streaming. Needs your own TMDB key (free for personal use; a business needs TMDB's commercial terms).{" "}
        <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener noreferrer">
          Get a key at themoviedb.org
        </a>
      </p>
      {c.keySet ? (
        <div className="row-form">
          <p className="ok-line grow">✓ Key saved</p>
          <button type="button" disabled={busy} onClick={removeKey}>
            Remove key
          </button>
        </div>
      ) : (
        <form onSubmit={saveKey} className="row-form">
          <label className="grow">
            TMDB API key or read access token
            <input type="password" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} />
          </label>
          <button className="primary" disabled={busy || !key.trim()}>
            Save key
          </button>
        </form>
      )}
      {keyError && <p className="error">{keyError}</p>}
      {c.problem && (
        <div className="warn">
          <strong>{c.problem}</strong>
        </div>
      )}
      <div className="mv-field">
        <span className="mv-field-label">Staff search</span>
        <label className="check">
          <input type="radio" name="catalog-scope" checked={c.scope === "library"} disabled={busy} onChange={() => saveScope("library")} /> Library only
        </label>
        <label className="check">
          <input type="radio" name="catalog-scope" checked={c.scope === "both"} disabled={busy} onChange={() => saveScope("both")} /> Library + catalog
        </label>
      </div>
      {c.scope === "both" && !c.keySet && <p className="muted small">Add a key to search the catalog.</p>}
      <div className="row-form">
        <label>
          Country for where to watch
          <input
            className="num"
            maxLength={2}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            placeholder="US"
            value={region}
            disabled={busy}
            onChange={(e) => setRegion(e.target.value.toUpperCase())}
            onBlur={saveRegion}
            onKeyDown={(e) => e.key === "Enter" && saveRegion()}
          />
        </label>
        <button type="button" disabled={busy || region.trim().toUpperCase() === c.region} onClick={saveRegion}>
          Save country
        </button>
      </div>
      <p className="muted small">Two letters, like US, CA or GB.</p>
      <p className="muted small">This product uses the TMDB API but is not endorsed or certified by TMDB. {WATCH_CREDIT}.</p>
    </section>
  );
}

export function AdminPage() {
  const venue = useVenue();
  const { phase, check, signOut } = useStaffAuth();
  const [state, setState] = useState<AdminState | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const notify: Notify = useCallback((text, error = false) => setNotice({ text, error }), []);
  const reload = useCallback(async () => {
    try {
      setState(await api.state());
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) void check();
    }
  }, [check]);
  useEffect(() => {
    document.title = "Movies settings";
  }, []);
  useEffect(() => {
    if (phase.kind === "ready") void reload();
  }, [phase.kind, reload]);
  useEffect(() => {
    if (!notice || notice.error) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  return (
    <div className="admin">
      <VenueAnnouncement ctx={venue} />
      <BoxAdminLink ctx={venue} />
      <AuthGate title="Movies settings" phase={phase} check={check}>
        <header className="top">
          <h1>Movies settings</h1>
          <nav>
            <a href={bgUrl("/staff")}>Pick a movie</a>
            <button className="link" onClick={() => void signOut()}>
              Sign out
            </button>
          </nav>
        </header>
        {notice && (
          <div className={`notice${notice.error ? " is-error" : ""}`} role="status">
            <span>{notice.text}</span>
            <button className="link" onClick={() => setNotice(null)} aria-label="Dismiss">
              ×
            </button>
          </div>
        )}
        {!state ? (
          <p className="muted center-page">Loading…</p>
        ) : (
          <main className="admin-main">
            <ServerCard state={state} reload={reload} notify={notify} />
            <SignInCard state={state} reload={reload} notify={notify} />
            <TvsCard state={state} notify={notify} reload={reload} />
            <ClosingCard state={state} notify={notify} reload={reload} />
            <CatalogCard state={state} notify={notify} reload={reload} />
            <p className="muted small center">Plex (on the same server) is planned: Jellyfin only for now.</p>
          </main>
        )}
      </AuthGate>
    </div>
  );
}
