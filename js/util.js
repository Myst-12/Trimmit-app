export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
export const uid = () => crypto.randomUUID();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function fmt(sec, tenths = false) {
  const t = tenths ? Math.round(Math.max(0, sec) * 10) / 10 : Math.floor(Math.max(0, sec) + 0.05);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const ss = tenths && s % 1 ? s.toFixed(1).padStart(4, '0') : String(Math.floor(s)).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

// "1:05", "1:05.5", "65", "1:02:03" -> seconds. null when it isn't a time.
export function parseTime(text) {
  const parts = String(text).trim().split(':');
  if (parts.length > 3 || !parts.every((p, i) => (i === parts.length - 1 ? /^\d+(\.\d+)?$/ : /^\d+$/).test(p))) return null;
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
