// YouTube source: official embedded player, driven by link. No account, no API key.
import { sleep } from '../util.js';

const ERRORS = {
  2: 'That YouTube link looks broken.',
  5: "This video can't play here.",
  100: 'This video was removed or is private.',
  101: "The owner doesn't allow this video to play outside YouTube.",
  150: "The owner doesn't allow this video to play outside YouTube.",
  153: 'YouTube refused the player. Open Trimit at http://127.0.0.1:5178.',
};

export function parseYouTube(text) {
  let u;
  try { u = new URL(/^https?:/i.test(text.trim()) ? text.trim() : `https://${text.trim()}`); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') id = u.pathname.slice(1);
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = u.searchParams.get('v') ?? u.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/]+)/)?.[1];
  }
  if (!/^[\w-]{11}$/.test(id ?? '')) return null;
  const t = (u.searchParams.get('t') ?? u.searchParams.get('start') ?? '').match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  return { id, at: t ? (+t[1] || 0) * 3600 + (+t[2] || 0) * 60 + (+t[3] || 0) : 0 };
}

export function parseYouTubeList(text) {
  try {
    const u = new URL(/^https?:/i.test(text.trim()) ? text.trim() : `https://${text.trim()}`);
    const id = /(^|\.)(youtube\.com|youtu\.be)$/.test(u.hostname) && u.searchParams.get('list');
    return /^[\w-]{10,}$/.test(id || '') ? id : null;
  } catch { return null; }
}

// YouTube's own charts. They're ordinary public playlists, so no API key is needed.
const CHARTS = ['PL4fGSI1pDJn6puJdseH2Rt9sMvt9E2M4i', 'PL4fGSI1pDJn4pTWyM3t61lOyZ6_4jcNOw', 'PL4fGSI1pDJn40WjZ6utkIuj2rNg-7iGsq'];

const oembed = (url) => fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`);
const watch = (id) => `https://www.youtube.com/watch?v=${id}`;
const toSong = (id, d) => ({
  id, title: d.title, artist: d.author_name.replace(/ - Topic$/, ''), url: watch(id), duration: 0,
  cover: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
});

// Titles for many videos, eight at a time. Private and removed ones are left out.
async function songsFor(ids, progress = () => {}) {
  const out = [];
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < ids.length) {
      const i = next++;
      try { const r = await oembed(watch(ids[i])); if (r.ok) out[i] = toSong(ids[i], await r.json()); } catch { /* skip */ }
      progress(++done, ids.length);
    }
  }));
  return out.filter(Boolean);
}

export class YouTubeSource {
  #player = null;
  #ready;
  #id = null;
  #error = null;
  #played = false;

  constructor(mount) { this.mount = mount; }

  // Pre-loads the player so the first click plays quickly.
  connect() {
    this.#ready ??= this.#create().catch((e) => { this.#ready = null; throw e; });
    return this.#ready;
  }

  #api = null;
  #script() {
    if (window.YT?.Player) return Promise.resolve();
    return (this.#api ??= new Promise((resolve, reject) => {
      window.onYouTubeIframeAPIReady = resolve;
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = () => { s.remove(); this.#api = null; reject(new Error("Couldn't reach YouTube. Check your internet connection.")); };
      document.head.append(s);
    }));
  }

  // The video ids in a playlist, read by a throwaway player that never plays anything.
  async #ids(list) {
    await this.#script();
    const box = document.createElement('div'), el = document.createElement('div');
    box.style.cssText = 'position:fixed;left:-400px;top:0;width:200px;height:200px';
    box.append(el);
    document.body.append(box);
    let player;
    try {
      player = await new Promise((resolve) => { const p = new YT.Player(el, { events: { onReady: () => resolve(p) } }); });
      player.cuePlaylist({ list, listType: 'playlist' });
      for (let i = 0; i < 40; i++) {
        await sleep(200);
        const ids = player.getPlaylist?.();
        if (ids?.length) return [...new Set(ids)];
      }
      return [];
    } finally { player?.destroy(); box.remove(); }
  }

  async importList(text, progress) {
    const list = parseYouTubeList(text);
    if (!list) throw new Error('Paste a YouTube playlist link. It has “list=” in it.');
    const [ids, info] = await Promise.all([this.#ids(list), oembed(`https://www.youtube.com/playlist?list=${list}`).then((r) => (r.ok ? r.json() : null), () => null)]);
    if (!ids.length) throw new Error("YouTube won't share this playlist. Make it public or unlisted. Auto-made mixes don't work.");
    const songs = await songsFor(ids, progress);
    return { name: info?.title ?? 'YouTube playlist', songs, skipped: ids.length - songs.length };
  }

  // Charts for Home, remembered for a day.
  async discover(artists, known) {
    const KEY = 'trimit.youtube.charts';
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY)); } catch { /* fetch again */ }
    if (!(Date.now() - saved?.at < 864e5)) {
      const shelves = [];
      for (const list of CHARTS) {
        try {
          const [ids, info] = await Promise.all([this.#ids(list), oembed(`https://www.youtube.com/playlist?list=${list}`).then((r) => r.json())]);
          if (ids.length) shelves.push({ id: list, title: info.title, songs: await songsFor(ids.slice(0, 20)) });
        } catch { /* leave this chart out */ }
      }
      saved = { at: Date.now(), shelves };
      if (shelves.length) localStorage.setItem(KEY, JSON.stringify(saved));
    }
    return saved.shelves.map((s) => ({ ...s, songs: s.songs.filter((x) => !known.has(x.id)) }));
  }

  async #create() {
    await this.#script();
    const el = document.createElement('div');
    this.mount.replaceChildren(el);
    await new Promise((resolve) => {
      this.#player = new YT.Player(el, {
        width: '100%', height: '100%',
        playerVars: { controls: 0, disablekb: 1, playsinline: 1, rel: 0, iv_load_policy: 3, origin: location.origin },
        events: {
          onReady: resolve,
          onError: (e) => { this.#error = ERRORS[e.data] ?? `YouTube error ${e.data}.`; },
          onStateChange: (e) => { if (e.data === 1) this.#played = true; },
        },
      });
    });
    this.#player.unMute();
  }

  async find(text) {
    const link = parseYouTube(text);
    if (!link) throw new Error('Paste a YouTube link, like https://youtu.be/…');
    let r;
    try { r = await oembed(watch(link.id)); }
    catch { throw new Error("Couldn't reach YouTube. Check your internet connection."); }
    if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? ERRORS[101] : ERRORS[100]);
    return { at: link.at, songs: [toSong(link.id, await r.json())] };
  }

  async load(song, at, signal) {
    await this.connect();
    if (signal.aborted) return;
    this.#error = null;
    if (this.#id === song.id && this.#played) {
      this.#player.seekTo(at, true);
      this.#player.playVideo();
      return;
    }
    this.#id = song.id;
    this.#played = false;
    this.#player.loadVideoById({ videoId: song.id, startSeconds: at });
    while (!this.#played && !signal.aborted) {
      if (this.#error) { this.#id = null; throw new Error(this.#error); }
      await sleep(50);
    }
  }

  pause() { this.#player?.pauseVideo?.(); }
  resume() { this.#player?.playVideo?.(); }
  seek(sec) { this.#player?.seekTo?.(sec, true); }
  setVolume(v) { this.#player?.setVolume?.(Math.round(v * 100)); }

  state() {
    const p = this.#player;
    if (!p?.getPlayerState) return { id: null, position: 0, duration: 0, paused: true, ended: false };
    const s = p.getPlayerState();
    return { id: this.#id, position: p.getCurrentTime() || 0, duration: p.getDuration() || 0, paused: s !== 1 && s !== 3, ended: s === 0 };
  }

  destroy() {
    this.#player?.destroy?.();
    this.#player = this.#ready = this.#id = null;
    this.mount.replaceChildren();
  }
}
