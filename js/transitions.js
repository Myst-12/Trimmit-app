export const MAX_FADE = 8; // seconds

// How one song hands over to the next. Only one song ever plays at a time, so these shape
// the end of one and the start of the other. Times are in seconds; null means "use the song's own fade, or the Fade slider".
//   out / in: fades   wait: silence between   spill: put the fades outside the chosen part
export const MIXES = [
  { id: 'fade', name: 'Fade', about: "Uses each song's own fades, or the Fade slider", out: null, in: null },
  { id: 'quick', name: 'Quick fade', about: 'A short dip, barely noticeable', out: 0.6, in: 0.4 },
  { id: 'cut', name: 'Hard cut', about: 'Straight into the next song', out: 0, in: 0 },
  { id: 'slow', name: 'Slow fade', about: 'Long and gentle, for calm songs', out: 6, in: 4 },
  { id: 'drop', name: 'Drop in', about: 'Fades out, then the next hits at full volume', out: 3, in: 0 },
  { id: 'rise', name: 'Rise', about: 'Stops, then the next slowly builds up', out: 0.2, in: 5 },
  { id: 'breath', name: 'Breather', about: 'Fades out, a moment of silence, then the next', out: 1.5, in: 0.8, wait: 1.5 },
  { id: 'spill', name: 'Full part', about: 'Fades outside your part, so all of it plays at full volume', out: 3, in: 2, spill: true },
];
export const mixOf = (id) => MIXES.find((m) => m.id === id) ?? MIXES[0];

// A song's own sound, kept on its clip. Missing means "same as the player".
//   vol: 0..1, on top of the main volume   fin / fout: fade in and out, in seconds
const OWN = { vol: 1, fin: MAX_FADE, fout: MAX_FADE };
export const ownSound = (clip) => Object.fromEntries(Object.entries(OWN)
  .filter(([k, max]) => typeof clip?.[k] === 'number' && clip[k] >= 0 && clip[k] <= max).map(([k]) => [k, clip[k]]));

const END_GUARD = 0.35; // stop just before the real end, so the source never auto-ends or shows an end screen

// What really plays: from, to, and the fades. enter: the transition that led here, if any.
export function shape(item, enter, fade, duration = item.song.duration) {
  const last = duration ? duration - END_GUARD : Infinity;
  const end = Math.max(item.start + 0.2, Math.min(item.end, last));
  if (item.raw) return { start: item.start, end, in: 0, out: 0 };
  const a = mixOf(enter), b = mixOf(item.mix);
  const lead = a.spill ? Math.min(a.in, item.start) : 0;
  const tail = b.spill ? Math.max(0, Math.min(b.out, last - end)) : 0;
  let fadeIn = a.spill ? lead : a.in ?? item.fin ?? fade, fadeOut = b.spill ? tail : b.out ?? item.fout ?? fade;
  // A part shorter than its fades: shrink them to fit.
  const fit = Math.min(1, (end - item.start + lead + tail) / (fadeIn + fadeOut || 1));
  return { start: item.start - lead, end: end + tail, in: fadeIn * fit, out: fadeOut * fit };
}

// 0..1 loudness at a position.
export function gainAt(s, pos) {
  const up = s.in ? (pos - s.start) / s.in : 1, down = s.out ? (s.end - pos) / s.out : 1;
  return Math.sin(Math.min(1, Math.max(0, Math.min(up, down))) * Math.PI / 2);
}
