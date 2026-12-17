// A TV the box can't hand a video (a Roku) is named to staff, never offered for a movie.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { BarGames } from "@bargames/sdk/server";
import { createBoxVideo } from "../src/video.js";

test("box video: TVs without video are kept apart, named for staff", async () => {
  const bg = {
    connected: true,
    tvs: async () => [
      { id: "atv", name: "Bar Apple TV", kind: "appletv", online: true, canLaunch: [], video: { kind: "appletv", model: "Apple TV 4K (gen 3)" } },
      { id: "roku1", name: "Patio Roku", kind: "roku", online: true, canLaunch: [] },
    ],
  } as unknown as BarGames;
  const v = createBoxVideo(bg);
  assert.deepEqual(v.others?.(), []);
  const tvs = await v.tvs();
  assert.deepEqual(tvs.map((t) => t.id), ["atv"]);
  assert.deepEqual(v.others?.(), [{ id: "roku1", name: "Patio Roku" }]);
});
