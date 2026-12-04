import { formatDuration } from "../lib/duration.mjs";

export function renderQueue(tracks) {
  if (tracks.length === 0) return "Nothing up next";
  const rows = tracks.map((track) => `${formatDuration(track.seconds)}  ${track.title}`);
  return ["Up next", ...rows].join("\n");
}
