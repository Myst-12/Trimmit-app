import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultLang, fromSpeech, otherGuesses, splitNames } from '../js/names.js';

test('names split at commas only', () => {
  assert.deepEqual(splitNames('Dune, duet ,, Kiss the Ring,\n dune, '), ['Dune', 'duet', 'Kiss the Ring']);
  assert.deepEqual(splitNames('Dune duet'), ['Dune duet']);
  assert.deepEqual(splitNames(' , '), []);
});

test('misheard commas still split; words containing them do not', () => {
  assert.deepEqual(splitNames(fromSpeech('Dune coma duet Kama Tum Hi Ho कॉमा Kesariya')), ['Dune', 'duet', 'Tum Hi Ho', 'Kesariya']);
  assert.deepEqual(splitNames(fromSpeech('Comatose comma Karma')), ['Comatose', 'Karma']);
});

test('other guesses line up with the name they replace', () => {
  const g = (...t) => t.map((transcript) => ({ transcript }));
  const m = otherGuesses([g('June comma duet', 'Dune comma duet', 'Doom comma do it', 'dune duet'), g('hello')]);
  assert.deepEqual([...m], [['june', ['Dune', 'Doom']], ['duet', ['do it']]]);
});

test('accent default', () => {
  assert.equal(defaultLang('Asia/Kolkata', 'en-US'), 'en-IN');
  assert.equal(defaultLang('Asia/Calcutta', 'hi-IN'), 'hi-IN');
  assert.equal(defaultLang('Europe/London', 'en-GB'), 'en-GB');
});

test('spoken commas and ums', () => {
  assert.deepEqual(splitNames(fromSpeech('Dune comma duet uh comma Kiss the Ring.')), ['Dune', 'duet', 'Kiss the Ring']);
  assert.deepEqual(splitNames(fromSpeech('um Dune, comma, duet Comma something else')), ['Dune', 'duet', 'something else']);
  assert.equal(fromSpeech('Summer comma Umbrella'), 'Summer, Umbrella');
});
