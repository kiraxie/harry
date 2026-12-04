import assert from "node:assert/strict";
import test from "node:test";
import { renderPlaylist } from "./playlist.mjs";
import { renderQueue } from "./queue.mjs";
import { renderSearch } from "./search.mjs";

const tracks = [
  { title: "Harbour Lights", artist: "The Tides", seconds: 252 },
  { title: "Paper Moon", artist: "June Avery", seconds: 198 },
];

test("the playlist numbers its tracks", () => {
  assert.equal(
    renderPlaylist("Evening", tracks),
    "Evening\n1. Harbour Lights - The Tides  4:12\n2. Paper Moon - June Avery  3:18",
  );
});

test("the queue lists what plays next", () => {
  assert.equal(renderQueue(tracks), "Up next\n4:12  Harbour Lights\n3:18  Paper Moon");
  assert.equal(renderQueue([]), "Nothing up next");
});

test("search matches titles in any case", () => {
  assert.equal(renderSearch("moon", tracks), "Paper Moon (3:18) by June Avery");
  assert.equal(renderSearch("sun", tracks), 'No results for "sun"');
});
