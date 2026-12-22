import test from 'node:test';
import assert from 'node:assert/strict';
import { fromSpeech, splitNames } from '../js/names.js';

test('names split at commas only', () => {
  assert.deepEqual(splitNames('Dune, duet ,, Kiss the Ring,\n dune, '), ['Dune', 'duet', 'Kiss the Ring']);
  assert.deepEqual(splitNames('Dune duet'), ['Dune duet']);
  assert.deepEqual(splitNames(' , '), []);
});

test('spoken commas and ums', () => {
  assert.deepEqual(splitNames(fromSpeech('Dune comma duet uh comma Kiss the Ring.')), ['Dune', 'duet', 'Kiss the Ring']);
  assert.deepEqual(splitNames(fromSpeech('um Dune, comma, duet Comma something else')), ['Dune', 'duet', 'something else']);
  assert.equal(fromSpeech('Summer comma Umbrella'), 'Summer, Umbrella');
});
