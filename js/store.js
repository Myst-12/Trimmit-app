// One library per source, saved in this browser.
import { uid } from './util.js';

const DEFAULTS = { volume: 0.8, fade: 2, shuffle: false, repeat: 'all' };

export class Store {
  constructor(source) {
    this.key = `trimit.${source}`;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(this.key)); } catch { /* unreadable: start fresh */ }
    this.playlists = saved?.playlists ?? [];
    this.recent = saved?.recent ?? []; // newest first: { list, clip }
    this.settings = { ...DEFAULTS, ...saved?.settings };
    if (!this.playlists.length) this.addPlaylist('My best parts');
  }

  save() {
    localStorage.setItem(this.key, JSON.stringify({ playlists: this.playlists, settings: this.settings, recent: this.recent }));
  }

  // Where you were: open page, half-finished trim, part in the player.
  loadUi() { try { return JSON.parse(localStorage.getItem(`${this.key}.ui`)) ?? {}; } catch { return {}; } }
  saveUi(ui) { localStorage.setItem(`${this.key}.ui`, JSON.stringify(ui)); }

  playlist(id) { return this.playlists.find((p) => p.id === id); }

  played(list, clip) {
    this.recent = [{ list, clip }, ...this.recent.filter((r) => r.clip !== clip)].slice(0, 12);
    this.save();
  }

  recentParts() {
    return this.recent.map((r) => {
      const p = this.playlist(r.list), clip = p?.clips.find((c) => c.id === r.clip);
      return clip && { p, clip };
    }).filter(Boolean);
  }

  addPlaylist(name, clips = []) {
    const p = { id: uid(), name, clips };
    this.playlists.push(p);
    this.save();
    return p;
  }

  // Insert, or replace the clip with the same id.
  putClip(playlistId, clip) {
    const { clips } = this.playlist(playlistId);
    const i = clips.findIndex((c) => c.id === clip.id);
    if (i < 0) clips.push(clip); else clips[i] = clip;
    this.save();
  }

  move(playlistId, clipId, to) {
    const { clips } = this.playlist(playlistId);
    const from = clips.findIndex((c) => c.id === clipId);
    if (from < 0 || to < 0 || to >= clips.length || to === from) return false;
    clips.splice(to, 0, ...clips.splice(from, 1));
    this.save();
    return true;
  }
}
