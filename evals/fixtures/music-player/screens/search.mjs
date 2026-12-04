import { formatDuration } from "../lib/duration.mjs";

export function renderSearch(query, tracks) {
  const needle = query.toLowerCase();
  const hits = tracks.filter((track) => track.title.toLowerCase().includes(needle));
  if (hits.length === 0) return `No results for "${query}"`;
  return hits
    .map((track) => `${track.title} (${formatDuration(track.seconds)}) by ${track.artist}`)
    .join("\n");
}
