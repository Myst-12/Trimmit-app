import test from 'node:test';
import assert from 'node:assert/strict';
import { fmt, parseTime } from '../js/util.js';
import { Queue, shuffled } from '../js/queue.js';
import { gainAt, endOf } from '../js/engine.js';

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
  assert.equal(gainAt(item, 10, 2), 0);
  assert.equal(gainAt(item, 15, 2), 1);
  assert.ok(gainAt(item, 19.9, 2) < 0.1);
  assert.equal(gainAt(item, 10, 0), 1);
  assert.ok(endOf({ start: 10, end: 100, song: { duration: 100 } }) < 100);
});
