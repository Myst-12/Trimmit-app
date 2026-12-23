import test from 'node:test';
import assert from 'node:assert/strict';
import { fmt, parseTime } from '../js/util.js';
import { Queue, shuffled } from '../js/queue.js';
import { MIXES, gainAt, shape } from '../js/transitions.js';

globalThis.location ??= { origin: 'http://127.0.0.1:5178' };
const { parseYouTube } = await import('../js/sources/youtube.js');
const { parseSpotify } = await import('../js/sources/spotify.js');

test('times', () => {
  assert.equal(parseTime('1:05'), 65);
  assert.equal(parseTime('65.5'), 65.5);
  assert.equal(parseTime('1:02:03'), 3723);
  for (const bad of ['', 'a', '1:', '1:2:3:4', '-5']) assert.equal(parseTime(bad), null);
  assert.equal(fmt(65), '1:05');
  assert.equal(fmt(65.5, true), '1:05.5');
  assert.equal(fmt(59.97, true), '1:00');
  assert.equal(fmt(3723), '1:02:03');
});

test('links', () => {
  const id = 'aqz-KE-bpKQ';
  assert.deepEqual(parseYouTube(`https://youtu.be/${id}?t=1m5s`), { id, at: 65 });
  assert.deepEqual(parseYouTube(`https://music.youtube.com/watch?v=${id}&list=x&t=90`), { id, at: 90 });
  assert.equal(parseYouTube(`youtube.com/shorts/${id}`).id, id);
  assert.equal(parseYouTube(`https://evil.com/watch?v=${id}`), null);
  assert.equal(parseYouTube('some song'), null);
  const sp = '4uLU6hMCjMI75M1A2tKUQC';
  assert.deepEqual(parseSpotify(`https://open.spotify.com/intl-de/track/${sp}?si=1`), { type: 'track', id: sp });
  assert.deepEqual(parseSpotify(`spotify:album:${sp}`), { type: 'album', id: sp });
  assert.equal(parseSpotify('dune'), null);
});

test('queue: order, repeat, edits while playing', () => {
  const q = new Queue(), o = { repeat: 'off', shuffle: false };
  q.start('p', ['a', 'b', 'c'], 'b', false);
  assert.equal(q.next(o), 'c');
  assert.equal(q.next(o), null);
  assert.equal(q.next({ ...o, repeat: 'all' }), 'a');
  assert.equal(q.next({ ...o, repeat: 'one', auto: true }), 'a');
  assert.equal(q.next({ ...o, repeat: 'one' }), 'b');
  q.sync(['b', 'c', 'a'], false);
  assert.equal(q.next(o), 'c');
  assert.equal(q.prev(o), 'b');
});

test('queue: shuffle plays everything once and never repeats across the loop', () => {
  for (let n = 0; n < 200; n++) {
    const ids = ['a', 'b', 'c', 'd'], q = new Queue(), o = { repeat: 'all', shuffle: true };
    const seen = [q.start('p', ids, 'c', true)];
    for (let i = 0; i < 3; i++) seen.push(q.next(o));
    assert.equal(seen[0], 'c');
    assert.deepEqual([...seen].sort(), ids);
    assert.notEqual(q.next(o), seen.at(-1));
  }
  assert.equal(shuffled(['a']).length, 1);
});

test('fades', () => {
  const item = { start: 10, end: 20, song: { duration: 100 } };
  const s = shape(item, null, 2);
  assert.equal(gainAt(s, 10), 0);
  assert.equal(gainAt(s, 15), 1);
  assert.ok(gainAt(s, 19.9) < 0.1);
  assert.equal(gainAt(shape(item, null, 0), 10), 1);
  assert.ok(shape({ start: 10, end: 100, song: { duration: 100 } }, null, 2).end < 100);
});

test("a song's own fades beat the slider, and fixed transitions beat both", () => {
  const part = { start: 10, end: 30, song: { duration: 100 }, fin: 1, fout: 6 };
  const fades = (mix, enter) => { const s = shape({ ...part, mix }, enter, 2); return [s.in, s.out]; };
  assert.deepEqual(fades(), [1, 6]);
  assert.deepEqual(fades('cut', 'rise'), [5, 0]);
  assert.equal(shape({ ...part, fin: 0 }, null, 2).in, 0);
  assert.equal(shape({ ...part, fin: undefined }, null, 2).in, 2);
});

test('transitions', () => {
  const song = { duration: 100 }, part = { start: 10, end: 20, song };
  // Drop in: the next part starts at full volume, whatever the slider says.
  assert.equal(gainAt(shape(part, 'drop', 4), 10), 1);
  // Full part: every second of the part at full volume, fades outside it.
  const s = shape({ ...part, mix: 'spill' }, 'spill', 2);
  assert.deepEqual([s.start, s.end], [8, 23]);
  assert.ok(gainAt(s, 10) === 1 && gainAt(s, 20) === 1 && gainAt(s, 8) === 0 && gainAt(s, 23) === 0);
  // No room before the song starts or after it ends.
  const edge = shape({ start: 0, end: 100, song, mix: 'spill' }, 'spill', 2);
  assert.ok(edge.start === 0 && edge.end < 100 && gainAt(edge, 0) === 1);
  // Every combination stays sane on a very short part.
  for (const a of MIXES) for (const b of MIXES) {
    const x = shape({ start: 5, end: 6, song, mix: b.id }, a.id, 8);
    assert.ok(x.in + x.out <= x.end - x.start + 1e-9, `${a.id} ${b.id}`);
  }
});
