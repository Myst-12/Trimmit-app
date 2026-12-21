// Plays one part of a song at a time: start point, end point, fades. Knows nothing about
// Spotify or YouTube; a source gives it load / pause / resume / seek / setVolume / state.
import { clamp, sleep } from './util.js';

const TICK = 50;
const END_GUARD = 0.35; // stop just before the real end, so the source never auto-ends or shows an end screen

export const endOf = (item, duration = item.song.duration) =>
  Math.max(item.start + 0.2, duration ? Math.min(item.end, duration - END_GUARD) : item.end);

// 0..1 loudness at a position inside the part.
export function gainAt(item, pos, fade, duration) {
  if (item.raw || !fade) return 1;
  const end = endOf(item, duration);
  const len = Math.min(fade, (end - item.start) / 2);
  return Math.sin(clamp(Math.min((pos - item.start) / len, (end - pos) / len), 0, 1) * Math.PI / 2);
}

export class Engine extends EventTarget {
  item = null;
  mode = 'queue'; // or 'preview', while trimming
  playing = false; // what the user asked for
  loading = false;
  pos = 0;
  #ctl = null;
  #hold = null; // after a jump, ignore stale positions until the source catches up
  #mismatch = 0;
  #vol = -1;
  #tickAt = 0;
  #timer;

  constructor(source, settings) {
    super();
    this.source = source;
    this.settings = settings;
    this.#timer = startTimer(() => this.tick());
  }

  #emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  #setVolume(v) {
    if (Math.abs(v - this.#vol) < 0.004 && !(v === 0 && this.#vol !== 0)) return;
    this.#vol = v;
    this.source.setVolume(v);
  }

  // Position right now, for smooth drawing between ticks.
  now() {
    if (!this.item) return 0;
    if (!this.playing || this.loading || !this.#tickAt) return this.pos;
    return Math.min(this.pos + Math.min(0.15, (performance.now() - this.#tickAt) / 1000), endOf(this.item));
  }

  async play(item, { at = item.start, mode = 'queue' } = {}) {
    this.source.activate?.();
    this.#ctl?.abort();
    const { signal } = (this.#ctl = new AbortController());
    this.#tickAt = 0;
    const wasAudible = this.playing && !this.loading;
    Object.assign(this, { item, mode, pos: at, playing: true, loading: true });
    this.#emit('change');
    try {
      if (wasAudible && this.#vol > 0.02) {
        const from = this.#vol;
        for (let i = 4; i >= 0 && !signal.aborted; i--) { this.#setVolume((from * i) / 5); await sleep(35); }
      }
      if (signal.aborted) return;
      this.#setVolume(this.settings.volume * gainAt(item, at, this.settings.fade));
      await this.source.load(item.song, at, signal);
    } catch (error) {
      if (signal.aborted) return;
      this.playing = this.loading = false;
      this.#emit('change');
      this.#emit('fail', { error, item });
      return;
    }
    if (signal.aborted) return;
    this.loading = false;
    this.#mismatch = 0;
    if (Math.abs(this.pos - at) > 0.3) this.source.seek(this.pos); // jumped while it was loading
    this.#holdAt(this.pos);
    if (!this.playing) this.source.pause();
    this.#emit('change');
    this.#emit('started');
  }

  toggle() {
    if (!this.item) return;
    this.source.activate?.();
    if (this.playing) {
      this.playing = false;
      this.source.pause();
    } else if (this.loading) {
      this.playing = true;
      this.source.resume();
    } else {
      const s = this.source.state();
      if (s.id !== this.item.song.id) return void this.play(this.item, { at: this.pos, mode: this.mode });
      this.playing = true;
      if (Math.abs(s.position - this.pos) > 0.7) this.seek(this.pos);
      this.source.resume();
    }
    this.#mismatch = 0;
    this.#emit('change');
  }

  pause() { if (this.playing) this.toggle(); }

  seek(pos) {
    if (!this.item) return;
    this.pos = clamp(pos, this.item.start, endOf(this.item) - 0.1);
    this.#tickAt = 0;
    if (this.loading) return;
    this.#holdAt(this.pos);
    this.source.seek(this.pos);
  }

  // End of the queue: stay on this part, rewound and paused.
  finish() {
    this.playing = false;
    this.source.pause();
    this.pos = this.item.start;
    this.#emit('change');
  }

  // Forget the current part, or show another one without playing it.
  show(item, pos = item?.start ?? 0) {
    this.#ctl?.abort();
    if (this.item) this.source.pause();
    Object.assign(this, { item, pos, mode: 'queue', playing: false, loading: false });
    this.#emit('change');
  }

  destroy() {
    this.show(null);
    this.#timer();
  }

  #holdAt(pos) { this.#hold = { pos, until: Date.now() + 1500 }; }

  tick() {
    if (!this.item || this.loading) return;
    const s = this.source.state();
    const paused = s.paused || s.id !== this.item.song.id;

    if (s.id === this.item.song.id && s.duration && Math.abs(s.duration - (this.item.song.duration || 0)) > 0.5) {
      this.#emit('duration', { song: this.item.song, duration: s.duration });
    }

    // Paused or resumed outside Trimit's buttons (phone, media keys, clicking the video).
    if (paused === this.playing && !s.ended) {
      this.#mismatch ||= Date.now();
      if (Date.now() - this.#mismatch > 1500) {
        this.#mismatch = 0;
        this.playing = !paused;
        this.#emit('change');
      }
    } else this.#mismatch = 0;

    if (this.playing && !paused) {
      if (this.#hold && Date.now() < this.#hold.until && Math.abs(s.position - this.#hold.pos) > 1.2) return;
      this.#hold = null;
      this.pos = s.position;
      this.#tickAt = performance.now();
    } else this.#tickAt = 0;
    this.#setVolume(this.settings.volume * gainAt(this.item, this.pos, this.settings.fade));
    this.#emit('tick');

    if (this.playing && (s.ended || (!paused && this.pos >= endOf(this.item)))) {
      if (this.mode === 'preview') this.finish();
      else this.#emit('ended');
    }
  }
}

// Browsers slow page timers in background tabs; a worker's timer keeps going, so parts still end on time.
function startTimer(fn) {
  if (typeof Worker === 'undefined') { const t = setInterval(fn, TICK); return () => clearInterval(t); }
  const url = URL.createObjectURL(new Blob([`setInterval(()=>postMessage(0),${TICK})`], { type: 'text/javascript' }));
  const w = new Worker(url);
  w.onmessage = fn;
  return () => { w.terminate(); URL.revokeObjectURL(url); };
}
