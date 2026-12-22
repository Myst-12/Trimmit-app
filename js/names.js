// Several song names in one go, typed or spoken, with a comma between them.
export const MAX_NAMES = 20;

export function splitNames(text) {
  const seen = new Set(), out = [];
  for (const part of text.split(/[,，、\n]+/)) {
    const name = part.trim().replace(/\s+/g, ' ');
    if (name.length < 2 || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push(name);
  }
  return out;
}

// Dictation writes "comma" out as a word, often misheard, and keeps the ums.
export const fromSpeech = (text) => text
  .replace(/\b(u+h+|u+m+|uhm|erm+|hmm+)\b[,.]?/gi, ' ')
  .replace(/[\s,.]*(?<![\p{L}\p{M}])(?:commas?|coma|koma|kama|kamma|कॉमा|कोमा|कामा)(?![\p{L}\p{M}])[\s,.]*/giu, ', ')
  .replace(/\s+/g, ' ').replace(/ ,/g, ',').replace(/(, ?){2,}/g, ', ').replace(/^[\s,]+/, '').replace(/\.\s*$/, '');

// What else each name might have been: lower-case name -> other guesses. results is the browser's
// list; every entry holds its guesses, best first. Only guesses with the same commas line up.
export function otherGuesses(results) {
  const out = new Map();
  for (const guesses of results) {
    const [best, ...rest] = [...guesses].map((g) => splitNames(fromSpeech(g.transcript)));
    for (const names of rest) if (names.length === best?.length) names.forEach((name, i) => {
      const key = best[i].toLowerCase(), list = out.get(key) ?? [];
      if (name.toLowerCase() !== key && !list.some((x) => x.toLowerCase() === name.toLowerCase())) out.set(key, [...list, name]);
    });
  }
  return out;
}

const LANGS = [['en-IN', 'English (India)'], ['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['en-AU', 'English (Australia)'], ['hi-IN', 'Hindi'], ['pa-Guru-IN', 'Punjabi'], ['ta-IN', 'Tamil'], ['te-IN', 'Telugu'], ['es-ES', 'Spanish'], ['fr-FR', 'French']];
// Most browsers in India are set to US or UK English, which mishears Indian accents.
export function defaultLang(zone = Intl.DateTimeFormat().resolvedOptions().timeZone, lang = globalThis.navigator?.language || 'en-US') {
  return /^en/.test(lang) && /Kolkata|Calcutta/.test(zone) ? 'en-IN' : lang;
}
export const languages = (now) => (LANGS.some(([id]) => id === now) ? LANGS : [[now, now], ...LANGS]);

const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
export const canListen = !!Recognition;

const WHY = {
  'not-allowed': 'Trimit needs your microphone. Click the icon left of the web address, allow it, then try again.',
  'service-not-allowed': "This browser won't let Trimit listen. Try Chrome, or type the names.",
  'audio-capture': "I can't find a microphone.",
  network: 'Voice needs the internet. Check your connection.',
  'no-speech': "I didn't hear anything. Try again.",
};

// onText gets everything heard so far, and other guesses for each name; onEnd gets a message if something went wrong.
export function listen({ lang, onText, onEnd }) {
  const r = new Recognition();
  let problem = '';
  r.continuous = true;
  r.interimResults = true;
  r.maxAlternatives = 5;
  r.lang = lang;
  r.onresult = (e) => onText(fromSpeech([...e.results].map((x) => x[0].transcript).join(' ')), otherGuesses(e.results));
  r.onerror = (e) => { if (e.error !== 'aborted') problem = WHY[e.error] ?? 'Voice stopped working. Try again, or type the names.'; };
  r.onend = () => onEnd(problem);
  r.start();
  return r;
}
