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

  async #create() {
    if (!window.YT?.Player) {
      await new Promise((resolve, reject) => {
        window.onYouTubeIframeAPIReady = resolve;
        const s = document.createElement('script');
        s.src = 'https://www.youtube.com/iframe_api';
        s.onerror = () => { s.remove(); reject(new Error("Couldn't reach YouTube. Check your internet connection.")); };
        document.head.append(s);
      });
    }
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
    const url = `https://www.youtube.com/watch?v=${link.id}`;
    let r;
    try { r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`); }
    catch { throw new Error("Couldn't reach YouTube. Check your internet connection."); }
    if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? ERRORS[101] : ERRORS[100]);
    const d = await r.json();
    return {
      at: link.at,
      songs: [{
        id: link.id, title: d.title, artist: d.author_name.replace(/ - Topic$/, ''), url, duration: 0,
        cover: `https://i.ytimg.com/vi/${link.id}/mqdefault.jpg`,
      }],
    };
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
