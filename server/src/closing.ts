// After closing time (the venue's business hours, SDK 0.24.0), whatever is still on a TV is
// stopped, so a movie isn't left paused all night. Staff choose how long after closing.
//
// While the venue is open we remember when it closes (a "close 2 h later" tonight moves it).
// The first check past that time plus the wait stops every TV once. A movie staff start after
// that is their choice and is left alone (the player's own "left on" rule still covers it).

import type { VenueOpenState } from "@bargames/sdk";
import { log } from "./log.js";

export interface CloseStop {
  on: boolean;
  /** Minutes after closing time. */
  minutes: number;
}

export const DEFAULT_CLOSE_STOP: CloseStop = { on: true, minutes: 60 };
export const MAX_CLOSE_STOP_MINUTES = 12 * 60;

export function cleanCloseStop(x: unknown, was: CloseStop = DEFAULT_CLOSE_STOP): CloseStop {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const m = Number(o.minutes);
  return {
    on: typeof o.on === "boolean" ? o.on : was.on,
    minutes: Number.isFinite(m) ? Math.min(MAX_CLOSE_STOP_MINUTES, Math.max(0, Math.round(m))) : was.minutes,
  };
}

export interface ClosingDeps {
  now: () => number;
  venueOpen: () => Promise<VenueOpenState>;
  setting: () => CloseStop;
  /** Stops every TV that has something on; answers the TVs' names. */
  stopAll: () => Promise<string[]>;
}

export class Closing {
  /** Tonight's closing time, learned while the venue was open. */
  private closesAt: number | null = null;
  /** Whether the venue has business hours we can read (for the settings page). */
  known = false;
  why: VenueOpenState["why"];
  private busy = false;

  constructor(private d: ClosingDeps) {}

  /** When the TVs will be stopped (ms), if a closing time is known and the setting is on. */
  stopsAt(): number | null {
    const s = this.d.setting();
    return s.on && this.closesAt != null ? this.closesAt + s.minutes * 60_000 : null;
  }

  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const v = await this.d.venueOpen();
      this.known = v.known;
      this.why = v.why;
      if (!v.known) return; // no hours: limit nothing
      if (v.open) {
        const t = v.closesAt ? Date.parse(v.closesAt) : NaN;
        this.closesAt = Number.isFinite(t) ? t : null;
        return;
      }
      const at = this.stopsAt();
      if (this.closesAt == null) return;
      if (!this.d.setting().on) {
        this.closesAt = null;
        return;
      }
      if (at == null || this.d.now() < at) return;
      this.closesAt = null; // once a night
      const stopped = await this.d.stopAll();
      if (stopped.length) log.info("closing", "after closing time: stopped what was on", { tvs: stopped.join(", "), minutesAfter: this.d.setting().minutes });
    } catch (err) {
      log.warn("closing", "the closing-time check failed", { err: String(err) });
    } finally {
      this.busy = false;
    }
  }
}
