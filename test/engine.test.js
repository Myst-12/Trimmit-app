import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../js/engine.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

class Fake {
  s = { id: null, position: 0, duration: 100, paused: true }; t = 0; loads = []; vol = 0;
  constructor() { this.timer = setInterval(() => { if (!this.s.paused) this.s.position += 0.05; }, 50); }
  async load(song, at, signal) { this.loads.push(song.id); await wait(60); if (signal.aborted) return; if (song.bad) throw new Error('bad'); this.s = { id: song.id, position: at, duration: 100, paused: false }; }
  pause() { this.s.paused = true; } resume() { this.s.paused = false; } seek(p) { this.s.position = p; } setVolume(v) { this.vol = v; }
  state() { return { ...this.s, ended: false }; }
}
const clip = (id, start, end, extra) => ({ id, start, end, song: { id, duration: 100, ...extra } });

test('engine: plays only the part, fades to silence, then reports the end once', async (t) => {
  const f = new Fake(), e = new Engine(f, { volume: 1, fade: 0.2 });
  t.after(() => { e.destroy(); clearInterval(f.timer); });
  let ended = 0, volAtEnd;
  e.addEventListener('ended', () => { ended++; volAtEnd = f.vol; e.finish(); });
  e.play(clip('x', 30, 30.8));
  await wait(400);
  assert.ok(e.pos >= 30 && f.vol > 0.9, `pos ${e.pos} vol ${f.vol}`);
  await wait(1000);
  assert.equal(ended, 1);
  assert.ok(volAtEnd < 0.05);
  assert.equal(f.s.paused, true);
});

test("engine: a song's own volume scales the main one, live", async (t) => {
  const f = new Fake(), e = new Engine(f, { volume: 0.8, fade: 0 });
  t.after(() => { e.destroy(); clearInterval(f.timer); });
  const c = { ...clip('x', 30, 60), vol: 0.5 };
  e.play(c);
  await wait(250);
  assert.ok(Math.abs(f.vol - 0.4) < 0.01, `vol ${f.vol}`);
  c.vol = 0.25;
  await wait(150);
  assert.ok(Math.abs(f.vol - 0.2) < 0.01, `vol ${f.vol}`);
  e.play(clip('y', 5, 40));
  await wait(400);
  assert.ok(Math.abs(f.vol - 0.8) < 0.01, `vol ${f.vol}`);
});

test('engine: fast skipping keeps only the last choice; pause while loading sticks', async (t) => {
  const f = new Fake(), e = new Engine(f, { volume: 1, fade: 0 });
  t.after(() => { e.destroy(); clearInterval(f.timer); });
  e.play(clip('a', 0, 50)); e.play(clip('b', 5, 50)); e.play(clip('c', 9, 50));
  e.toggle();
  await wait(200);
  assert.equal(f.s.id, 'c');
  assert.equal(f.s.paused, true);
  assert.equal(e.playing, false);
  e.toggle();
  await wait(120);
  assert.ok(e.pos > 9 && !f.s.paused);
  let failed;
  e.addEventListener('fail', (x) => { failed = x.detail.error.message; });
  await e.play(clip('z', 0, 9, { bad: true }));
  assert.equal(failed, 'bad');
  assert.equal(e.playing, false);
});

test('engine: jumping while a song loads lands on the new spot', async (t) => {
  const f = new Fake(), e = new Engine(f, { volume: 1, fade: 0 });
  t.after(() => { e.destroy(); clearInterval(f.timer); });
  const p = e.play(clip('a', 0, 90));
  e.seek(40);
  await p;
  assert.ok(Math.abs(f.s.position - 40) < 0.2);
  assert.ok(Math.abs(e.now() - 40) < 0.2);
});
