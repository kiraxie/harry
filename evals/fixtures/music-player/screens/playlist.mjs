import { formatDuration } from "../lib/duration.mjs";

export function renderPlaylist(name, tracks) {
  const rows = tracks.map(
    (track, i) => `${i + 1}. ${track.title} - ${track.artist}  ${formatDuration(track.seconds)}`,
  );
  return [name, ...rows].join("\n");
}
