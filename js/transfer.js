// Playlists in and out as a file, for backup, sharing, or moving to another browser.
import { uid } from './util.js';
import { MIXES, ownSound } from './transitions.js';

export const UNKNOWN = 86400; // end of a full song whose length we don't know yet
export const fullClip = (song) => ({ id: uid(), song, start: 0, end: song.duration || UNKNOWN, full: true });

export function toFile(source, playlist) {
  const clips = playlist.clips.map(({ song, start, end, full, mix, ...rest }) => ({ song, start, end, ...(full && { full }), ...(mix && { mix }), ...ownSound(rest) }));
  return JSON.stringify({ app: 'trimit', version: 1, source, name: playlist.name, clips }, null, 2);
}

const RULES = {
  spotify: { name: 'Spotify', id: /^[A-Za-z0-9]{22}$/, url: (id) => `https://open.spotify.com/track/${id}` },
  youtube: { name: 'YouTube', id: /^[\w-]{11}$/, url: (id) => `https://www.youtube.com/watch?v=${id}` },
};

// Files can come from anyone, so rebuild every field instead of trusting it.
export function fromFile(source, text) {
  let d;
  try { d = JSON.parse(text); } catch { /* handled below */ }
  if (d?.app !== 'trimit' || !Array.isArray(d.clips)) throw new Error("That isn't a Trimit playlist file.");
  const rule = RULES[source];
  if (d.source !== source) throw new Error(`That playlist is from ${RULES[d.source]?.name ?? 'somewhere else'}. Switch over there to import it.`);
  const str = (v) => String(v ?? '').slice(0, 300);
  const clips = d.clips.slice(0, 2000).flatMap((c) => {
    const s = c?.song, start = Number(c?.start), end = Number(c?.end);
    if (!rule.id.test(s?.id ?? '') || !(start >= 0) || !(end > start) || end > UNKNOWN) return [];
    const song = { id: s.id, title: str(s.title), artist: str(s.artist), duration: Number(s.duration) || 0, url: rule.url(s.id), cover: /^https:\/\//.test(s.cover) ? str(s.cover) : '' };
    return [{ id: uid(), song, start, end, ...(c.full === true && { full: true }), ...(MIXES.some((m) => m.id === c.mix) && { mix: c.mix }), ...ownSound(c) }];
  });
  if (!clips.length) throw new Error('That file has no songs Trimit can read.');
  return { name: str(d.name).trim().slice(0, 80) || 'Imported playlist', clips };
}
