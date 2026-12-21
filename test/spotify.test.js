import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map([['trimit.spotify.auth', JSON.stringify({ access: 'T', refresh: 'R', expires: Date.now() + 3.6e6 })]]);
globalThis.location ??= { origin: 'http://127.0.0.1:5178' };
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
globalThis.window = globalThis;
const { SpotifySource } = await import('../js/sources/spotify.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Stand-in for Spotify's player: time moves, songs start late, volume calls take a while.
function fakeSpotify({ startDelay = 100, swap = {} } = {}) {
  const on = {}, f = { calls: [], volumes: [], state: null, base: 0, t0: 0, fail404: 0, stale: null };
  const pos = () => (f.state.paused ? f.base : f.base + performance.now() - f.t0);
  const start = (ms) => { f.base = ms; f.t0 = performance.now(); };
  globalThis.Spotify = { Player: class {
    addListener(n, cb) { on[n] = cb; } connect() { setTimeout(() => on.ready({ device_id: 'D' })); } disconnect() {}
    async getCurrentState() { return f.state && { ...f.state, position: f.stale ?? pos() }; }
    async resume() { f.calls.push('resume'); start(pos()); f.state.paused = false; }
    async pause() { f.base = pos(); f.state.paused = true; }
    async seek(ms) { f.calls.push(`seek ${ms}`); start(ms); }
    async setVolume(v) { f.volumes.push(v); await wait(30); } activateElement() {}
  } };
  globalThis.fetch = async (url, o) => {
    if (f.fail404-- > 0) return new Response('{}', { status: 404 });
    const b = JSON.parse(o.body), id = b.uris[0].split(':')[2];
    f.calls.push([url, b]);
    setTimeout(() => {
      start(b.position_ms);
      const real = swap[id] ?? id;
      f.state = { duration: 200000, paused: false, track_window: { current_track: { id: real, uri: `spotify:track:${real}`, linked_from: { id } } } };
    }, startDelay);
    return new Response(null, { status: 204 });
  };
  return f;
}

test('starts at the right spot, reuses the loaded song, handles swapped track ids', async (t) => {
  const f = fakeSpotify({ swap: { WANT: 'OTHER' } }), s = new SpotifySource(), { signal } = new AbortController();
  t.after(() => s.destroy());
  f.fail404 = 1; // device not registered yet
  await s.load({ id: 'WANT' }, 32.5, signal);
  assert.equal(f.calls[0][0], 'https://api.spotify.com/v1/me/player/play?device_id=D');
  assert.deepEqual(f.calls[0][1], { uris: ['spotify:track:WANT'], position_ms: 32500 });
  assert.equal(s.state().id, 'WANT');
  assert.ok(Math.abs(s.state().position - 32.5) < 0.3);
  await s.load({ id: 'WANT' }, 10, signal);
  assert.deepEqual(f.calls.slice(1), ['seek 10000', 'resume']);
});

test('skipping fast never mistakes the previous song for the new one', async (t) => {
  const f = fakeSpotify({ startDelay: 250 }), s = new SpotifySource();
  t.after(() => s.destroy());
  const a = new AbortController();
  const first = s.load({ id: 'A' }, 5, a.signal);
  await wait(60);
  a.abort();
  await s.load({ id: 'B' }, 50, new AbortController().signal);
  await first;
  assert.equal(f.state.track_window.current_track.id, 'B');
  assert.equal(s.state().id, 'B');
});

test('late position reports after a jump are ignored', async (t) => {
  const f = fakeSpotify(), s = new SpotifySource();
  t.after(() => s.destroy());
  await s.load({ id: 'A' }, 5, new AbortController().signal);
  f.stale = 6000;
  s.seek(100);
  for (let i = 0; i < 13; i++) { await wait(100); assert.ok(s.state().position >= 99.9, `fell back to ${s.state().position}`); }
});

test('a fade ends on its last volume without flooding Spotify', async (t) => {
  const f = fakeSpotify(), s = new SpotifySource();
  t.after(() => s.destroy());
  await s.connect();
  for (let v = 40; v >= 0; v--) { s.setVolume(v / 40); await wait(10); }
  await wait(200);
  assert.equal(f.volumes.at(-1), 0);
  assert.ok(f.volumes.length < 12, `${f.volumes.length} calls`);
});
