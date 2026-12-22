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

// Dictation writes "comma" out as a word, and keeps the ums.
export const fromSpeech = (text) => text
  .replace(/\b(u+h+|u+m+|uhm|erm+|hmm+)\b[,.]?/gi, ' ')
  .replace(/[\s,.]*\bcomma\b[\s,.]*/gi, ', ')
  .replace(/\s+/g, ' ').replace(/ ,/g, ',').replace(/(, ?){2,}/g, ', ').replace(/^[\s,]+/, '').replace(/\.\s*$/, '');

const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
export const canListen = !!Recognition;

const WHY = {
  'not-allowed': 'Trimit needs your microphone. Click the icon left of the web address, allow it, then try again.',
  'service-not-allowed': "This browser won't let Trimit listen. Try Chrome, or type the names.",
  'audio-capture': "I can't find a microphone.",
  network: 'Voice needs the internet. Check your connection.',
  'no-speech': "I didn't hear anything. Try again.",
};

// onText gets everything heard so far; onEnd gets a message if something went wrong.
export function listen({ onText, onEnd }) {
  const r = new Recognition();
  let problem = '';
  r.continuous = true;
  r.interimResults = true;
  r.lang = navigator.language || 'en-US';
  r.onresult = (e) => onText(fromSpeech([...e.results].map((x) => x[0].transcript).join(' ')));
  r.onerror = (e) => { if (e.error !== 'aborted') problem = WHY[e.error] ?? 'Voice stopped working. Try again, or type the names.'; };
  r.onend = () => onEnd(problem);
  r.start();
  return r;
}
