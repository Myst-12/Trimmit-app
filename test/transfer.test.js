import test from 'node:test';
import assert from 'node:assert/strict';
import { fromFile, fullClip, toFile } from '../js/transfer.js';
import { parseYouTubeList } from '../js/sources/youtube.js';

const song = { id: 'aqz-KE-bpKQ', title: 'T', artist: 'A', duration: 0, cover: 'https://i.ytimg.com/x.jpg', url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' };

test('a playlist survives export and import', () => {
  const p = { name: 'Mine', clips: [{ id: '1', song, start: 5, end: 9.5, mix: 'drop', vol: 0.4, fin: 0, fout: 6.5 }, fullClip(song)] };
  const back = fromFile('youtube', toFile('youtube', p));
  assert.equal(back.name, 'Mine');
  assert.deepEqual(back.clips.map(({ id, ...c }) => c), p.clips.map(({ id, ...c }) => c));
});

test('bad or hostile files are refused or cleaned', () => {
  assert.throws(() => fromFile('youtube', 'nope'), /isn't a Trimit/);
  assert.throws(() => fromFile('spotify', toFile('youtube', { name: 'x', clips: [fullClip(song)] })), /from YouTube/);
  const evil = { ...song, url: 'javascript:alert(1)', cover: 'javascript:1' };
  const { clips } = fromFile('youtube', JSON.stringify({ app: 'trimit', source: 'youtube', name: 'x', clips: [{ song: evil, start: 0, end: 5, vol: 40, fin: '<b>', fout: -1 }, { song, start: 9, end: 2 }] }));
  assert.equal(clips.length, 1);
  assert.equal(clips[0].song.url, song.url);
  assert.equal(clips[0].song.cover, '');
  assert.ok(!('vol' in clips[0] || 'fin' in clips[0] || 'fout' in clips[0]));
});

test('youtube playlist links', () => {
  assert.equal(parseYouTubeList('https://music.youtube.com/playlist?list=PL4fGSI1pDJn6puJdseH2'), 'PL4fGSI1pDJn6puJdseH2');
  assert.equal(parseYouTubeList('https://youtu.be/aqz-KE-bpKQ?list=PL4fGSI1pDJn6puJdseH2'), 'PL4fGSI1pDJn6puJdseH2');
  assert.equal(parseYouTubeList('https://notyoutube.com/playlist?list=PL4fGSI1pDJn6puJdseH2'), null);
  assert.equal(parseYouTubeList('https://youtu.be/aqz-KE-bpKQ'), null);
});
