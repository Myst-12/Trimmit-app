// Spotify source: Web API for finding songs, Web Playback SDK for sound (needs Premium).
import { sleep } from '../util.js';
import { token } from './spotify-auth.js';

export function parseSpotify(text) {
  const m = text.trim().match(/(?:open\.spotify\.com\/(?:intl-[\w-]+\/)?|^spotify:)(track|album|playlist)[/:]([A-Za-z0-9]{22})/);
  return m && { type: m[1], id: m[2] };
}

const toSong = (t, album = t.album) => ({
  id: t.id, title: t.name, artist: t.artists.map((a) => a.name).join(', '), lead: t.artists[0]?.name, duration: t.duration_ms / 1000,
  cover: album?.images?.[0]?.url ?? '', url: `https://open.spotify.com/track/${t.id}`,
});

const IDLE = { id: null, uri: null, position: 0, duration: 0, paused: true, at: 0 };

export class SpotifySource {
  #player = null;
  #device = null;
  #ready = null;
  #last = IDLE;
  #loaded = null; // { id, uri }: Spotify may swap a track for a regional twin with another id
  #poll = null;
  #jump = null; // { to, at }: after a seek, distrust old position reports for a moment
  #sending = Promise.resolve(); // play commands go out one at a time, in order
  #activated = false;
  #volume = { want: null, sent: null, busy: false };

  connect() {
    this.#ready ??= this.#create().catch((e) => { this.#teardown(); throw e; });
    return this.#ready;
  }

  async #create() {
    await token();
    if (!window.Spotify) {
      await new Promise((resolve, reject) => {
        window.onSpotifyWebPlaybackSDKReady = resolve;
        const s = document.createElement('script');
        s.src = 'https://sdk.scdn.co/spotify-player.js';
        s.onerror = () => { s.remove(); reject(new Error("Couldn't reach Spotify. Check your internet connection.")); };
        document.head.append(s);
      });
    }
    const p = (this.#player = new Spotify.Player({
      name: 'Trimit', volume: 0.5,
      getOAuthToken: (cb) => token().then(cb, () => {}),
    }));
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Spotify's player didn't start. Reload the page and try again.")), 20_000);
      const fail = (msg) => ({ message }) => { clearTimeout(timer); console.error(message); reject(new Error(msg)); };
      p.addListener('ready', ({ device_id }) => { clearTimeout(timer); this.#device = device_id; resolve(); });
      p.addListener('not_ready', () => { this.#device = null; });
      p.addListener('initialization_error', fail("This browser can't play Spotify. Use Chrome, Edge, Firefox or Safari."));
      p.addListener('authentication_error', fail('Spotify login expired. Disconnect, then connect again.'));
      p.addListener('account_error', fail('Spotify only allows this with Premium.'));
      p.addListener('playback_error', ({ message }) => console.error('Spotify playback:', message));
      p.addListener('player_state_changed', (s) => this.#update(s));
      p.connect();
    });
    this.#poll = setInterval(async () => this.#update(await p.getCurrentState()), 1000);
  }

  #update(s) {
    const t = s?.track_window?.current_track;
    if (!t) return (this.#last = IDLE);
    const now = performance.now(), old = this.#last;
    let position = s.position / 1000;
    if (old.uri === t.uri) {
      if (this.#jump && now - this.#jump.at < 1500) {
        const target = this.#jump.to + (s.paused ? 0 : (now - this.#jump.at) / 1000);
        if (Math.abs(position - target) > 1.5) position = this.#position(now);
      } else if (!old.paused && !s.paused) {
        // Reports wobble by a few 100 ms. Ease towards them so the playhead never twitches.
        const guess = this.#position(now), off = position - guess;
        if (Math.abs(off) < 0.5) position = guess + off * 0.15;
      }
    }
    this.#last = { id: t.id, linked: t.linked_from?.id, uri: t.uri, position, duration: s.duration / 1000, paused: s.paused, at: now };
    return this.#last;
  }

  #position(now = performance.now()) {
    const s = this.#last;
    return s.paused ? s.position : Math.min(s.duration, s.position + (now - s.at) / 1000);
  }

  async #api(path, options = {}, retry = 2) {
    let r;
    try {
      r = await fetch(`https://api.spotify.com/v1${path}`, { ...options, headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' } });
    } catch (e) {
      throw e instanceof TypeError ? new Error("Couldn't reach Spotify. Check your internet connection.") : e;
    }
    if (r.ok) return r.status === 204 ? null : r.json().catch(() => null);
    if (retry && r.status === 401) { await token(true); return this.#api(path, options, retry - 1); }
    if (retry && r.status === 429) {
      const wait = Number(r.headers.get('Retry-After') ?? 1);
      if (wait <= 5) { await sleep(wait * 1000); return this.#api(path, options, retry - 1); }
      throw new Error('Spotify asked us to slow down. Try again in a few minutes.');
    }
    if (retry && path.startsWith('/me/player') && (r.status === 404 || r.status >= 500)) { await sleep(700); return this.#api(path, options, retry - 1); }
    const message = (await r.json().catch(() => null))?.error?.message;
    if (r.status === 403) throw new Error(`Spotify refused: ${message ?? 'check that you have Premium and that this account is allowed in your Spotify app'}.`);
    if (r.status === 404) throw new Error("Spotify couldn't find that.");
    throw new Error(message ?? `Spotify error ${r.status}.`);
  }

  async find(text) {
    const link = parseSpotify(text);
    if (link?.type === 'track') return { at: 0, songs: [toSong(await this.#api(`/tracks/${link.id}`))] };
    if (link?.type === 'album') {
      const album = await this.#api(`/albums/${link.id}`);
      return { at: 0, list: true, name: album.name, songs: album.tracks.items.map((t) => toSong(t, album)) };
    }
    if (link?.type === 'playlist') throw new Error('That\'s a playlist. Use Import in your library to bring it in.');
    if (/^https?:|^spotify:/.test(text.trim())) throw new Error('Paste a Spotify song or album link, or type a name.');
    const r = await this.#api(`/search?${new URLSearchParams({ q: text.trim(), type: 'track', limit: 10 })}`);
    return { at: 0, list: true, songs: r.tracks.items.filter(Boolean).map((t) => toSong(t)) };
  }

  #me = null;
  me() { return (this.#me ??= this.#api('/me').catch((e) => { this.#me = null; throw e; })); }
  async avatar() { return (await this.me()).images?.at(-1)?.url; }

  // Your playlists. Spotify only lets apps open ones you own or help edit.
  async playlists() {
    const me = await this.me(), all = [];
    for (let offset = 0; offset < 500; offset += 50) {
      const r = await this.#api(`/me/playlists?limit=50&offset=${offset}`);
      all.push(...r.items.filter(Boolean));
      if (!r.next) break;
    }
    return all.filter((p) => p.owner?.id === me.id || p.collaborative).map((p) => ({
      title: p.name, count: (p.items ?? p.tracks)?.total ?? 0, cover: p.images?.[0]?.url ?? '', url: `https://open.spotify.com/playlist/${p.id}`,
    }));
  }

  async importList(text, progress = () => {}) {
    const link = parseSpotify(text);
    if (link?.type === 'album') { const { name, songs } = await this.find(text); return { name, songs, skipped: 0 }; }
    if (link?.type !== 'playlist') throw new Error('Paste a Spotify playlist or album link.');
    const closed = "Spotify won't let apps open this playlist. Only ones you own work: in Spotify, add its songs to a playlist of yours, then import that.";
    try {
      const { name } = await this.#api(`/playlists/${link.id}`);
      const rows = [];
      for (let offset = 0; offset < 2000; offset += 100) {
        const r = await this.#api(`/playlists/${link.id}/items?limit=100&offset=${offset}`);
        rows.push(...r.items);
        progress(rows.length, r.total);
        if (!r.next) break;
      }
      const songs = rows.map((r) => r.item ?? r.track).filter((t) => t?.id && t.type !== 'episode' && !t.is_local).map((t) => toSong(t));
      return { name, songs, skipped: rows.length - songs.length };
    } catch (e) {
      throw /refused|couldn't find/.test(e.message) ? new Error(closed) : e;
    }
  }

  // Spotify closed its recommendations to new apps, so suggest from artists you already like.
  async discover(artists, known) {
    const year = new Date().getFullYear();
    const wants = [
      ...artists.slice(0, 3).map((a) => ({ id: `more:${a}`, title: `More from ${a}`, q: `artist:"${a.replaceAll('"', '')}"` })),
      { id: 'fresh', title: `Out in ${year}`, q: `year:${year}` },
    ];
    const shelves = await Promise.all(wants.map(async ({ q, ...s }) => {
      const r = await this.find(q).catch(() => ({ songs: [] }));
      return { ...s, songs: r.songs.filter((x) => !known.has(x.id)) };
    }));
    return shelves.filter((s) => s.songs.length > 1);
  }

  // Your music, for Home. One part failing doesn't hide the others.
  async library() {
    const get = (path, pick) => this.#api(path).then((r) => r.items.map(pick).filter((x) => x?.id), () => []);
    const [top, recent, albums] = await Promise.all([
      get('/me/top/tracks?limit=20&time_range=short_term', (t) => toSong(t)),
      get('/me/player/recently-played?limit=40', (i) => toSong(i.track)),
      get('/me/albums?limit=20', ({ album: a }) => ({ id: a.id, title: a.name, artist: a.artists.map((x) => x.name).join(', '), cover: a.images?.[0]?.url ?? '', url: `https://open.spotify.com/album/${a.id}` })),
    ]);
    return { top, recent: [...new Map(recent.map((s) => [s.id, s])).values()].slice(0, 20), albums };
  }

  activate() { if (this.#player && !this.#activated) { this.#activated = true; this.#player.activateElement?.(); } } // must run inside the click

  async load(song, at, signal) {
    await this.connect();
    if (signal.aborted) return;
    if (this.state().id === song.id) {
      await this.seek(at);
      await this.#player.resume();
      return;
    }
    if (!this.#device) throw new Error('Spotify disconnected. Reload the page.');
    const turn = this.#sending;
    let done;
    this.#sending = new Promise((r) => { done = r; });
    await turn;
    if (signal.aborted) return done();
    const before = this.#last.uri;
    this.#loaded = this.#jump = null;
    await this.#api(`/me/player/play?device_id=${this.#device}`, {
      method: 'PUT', body: JSON.stringify({ uris: [`spotify:track:${song.id}`], position_ms: Math.round(at * 1000) }),
    }).finally(done);
    const sentAt = Date.now();
    for (const deadline = Date.now() + 12_000; Date.now() < deadline && !signal.aborted; await sleep(80)) {
      const s = this.#update(await this.#player.getCurrentState());
      if (s.uri && (s.id === song.id || s.linked === song.id || (s.uri !== before && Date.now() - sentAt > 2500))) {
        this.#loaded = { id: song.id, uri: s.uri };
        return;
      }
    }
    if (!signal.aborted) throw new Error("Spotify didn't start this song. Press play to try again.");
  }

  pause() { return this.#player?.pause(); }
  resume() { this.#player?.resume(); }
  seek(sec) {
    this.#jump = { to: sec, at: performance.now() };
    this.#last = { ...this.#last, position: sec, at: performance.now() };
    return this.#player?.seek(Math.round(sec * 1000));
  }

  // One volume command at a time, always ending on the latest value.
  async setVolume(v) {
    const vol = this.#volume;
    vol.want = v;
    if (vol.busy || !this.#player) return;
    vol.busy = true;
    while (vol.sent !== vol.want && this.#player) {
      vol.sent = vol.want;
      try { await this.#player.setVolume(vol.sent); } catch { /* the next change retries */ }
      await sleep(60);
    }
    vol.busy = false;
  }

  state() {
    const s = this.#last;
    return { id: s.uri && s.uri === this.#loaded?.uri ? this.#loaded.id : s.id, position: this.#position(), duration: s.duration, paused: s.paused, ended: false };
  }

  #teardown() {
    clearInterval(this.#poll);
    this.#player?.disconnect();
    this.#player = this.#device = this.#ready = this.#loaded = null;
    this.#last = IDLE;
    this.#activated = false;
    this.#volume.sent = null;
  }

  destroy() { this.#teardown(); }
}
