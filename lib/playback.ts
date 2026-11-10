type Stop = () => void;

let current: Stop | null = null;

/** Start this playback and stop whatever else is speaking. */
export function beginPlayback(stop: Stop): void {
  const previous = current;
  current = stop;
  if (previous && previous !== stop) previous();
}

/** Drop this playback only if it is still the one in front. */
export function endPlayback(stop: Stop): void {
  if (current === stop) current = null;
}
