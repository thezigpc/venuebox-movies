import React from "react";
import ReactDOM from "react-dom/client";
import { basePath, ErrorBoundary, OnScreenKeyboard } from "@bargames/gamekit/client";
import { StaffPage } from "./pages/StaffPage";
import { AdminPage } from "./pages/AdminPage";
import { GuestPage } from "./pages/GuestPage";
import { TvPage } from "./pages/TvPage";
import "./index.css";
import "./app.css";

// Four pages (bargames.json routes): player "/" the guest page (what's on, the vote), table
// "/tv" the screen a TV shows while it waits for a movie (the movie itself plays in the TV's
// own player), host "/staff" the staff picker and remote, admin "/admin" the settings.
const prefix = basePath();
const here = prefix && location.pathname.startsWith(prefix) ? location.pathname.slice(prefix.length) : location.pathname;
const path = here.replace(/\/+$/, "") || "/";
const Page = path === "/admin" ? AdminPage : path === "/staff" ? StaffPage : path === "/tv" ? TvPage : GuestPage;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary
      fallback={(_error, reload) => (
        <div className="center-page">
          <h1>Something broke</h1>
          <p className="muted">Reloading usually fixes it.</p>
          <button className="primary" onClick={reload}>
            Reload
          </button>
        </div>
      )}
    >
      <Page />
    </ErrorBoundary>
    {Page !== TvPage && <OnScreenKeyboard />}
  </React.StrictMode>,
);
