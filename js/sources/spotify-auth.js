// Spotify login (Authorization Code + PKCE). Runs in the browser; there is no client secret.
const KEY = 'trimit.spotify.auth';
const CLIENT = 'trimit.spotify.client';
const PENDING = 'trimit.spotify.pending';
const LIBRARY = ['user-top-read', 'user-read-recently-played', 'user-library-read']; // read-only, for Home
const PLAYLISTS = ['playlist-read-private', 'playlist-read-collaborative']; // read-only, for Import
const SCOPES = 'streaming user-read-email user-read-private user-read-playback-state user-modify-playback-state ' + LIBRARY.join(' ') + ' ' + PLAYLISTS.join(' ');
export const REDIRECT = `${location.origin}/callback`;

const read = () => JSON.parse(localStorage.getItem(KEY) ?? 'null');
const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => b64(crypto.getRandomValues(new Uint8Array(48)));

export const clientId = () => localStorage.getItem(CLIENT) ?? '';
export const loggedIn = () => !!read();
// People who connected before Home existed haven't granted these yet.
const granted = (list) => { const s = read()?.scope?.split(' ') ?? []; return list.every((x) => s.includes(x)); };
export const canReadLibrary = () => granted(LIBRARY);
export const canReadPlaylists = () => granted(PLAYLISTS);
export const logout = () => localStorage.removeItem(KEY);

export async function login(id) {
  localStorage.setItem(CLIENT, id);
  const verifier = random(), state = random();
  sessionStorage.setItem(PENDING, JSON.stringify({ verifier, state }));
  const challenge = b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
    client_id: id, response_type: 'code', redirect_uri: REDIRECT, scope: SCOPES,
    code_challenge_method: 'S256', code_challenge: challenge, state,
  });
}

// Back from Spotify. Throws with a readable reason when the login didn't work.
export async function finishLogin(params) {
  const pending = JSON.parse(sessionStorage.getItem(PENDING) ?? 'null');
  sessionStorage.removeItem(PENDING);
  if (params.get('error')) throw new Error(params.get('error') === 'access_denied' ? 'Spotify login was cancelled.' : `Spotify said: ${params.get('error')}`);
  if (!pending || pending.state !== params.get('state')) throw new Error('That login expired. Try connecting again.');
  await tokenRequest({ grant_type: 'authorization_code', code: params.get('code'), redirect_uri: REDIRECT, code_verifier: pending.verifier });
}

async function tokenRequest(body) {
  const r = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', body: new URLSearchParams({ client_id: clientId(), ...body }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (body.grant_type === 'refresh_token' && r.status === 400) logout();
    throw new Error(d.error_description ?? "Spotify login didn't work. Try again.");
  }
  localStorage.setItem(KEY, JSON.stringify({ access: d.access_token, refresh: d.refresh_token ?? read()?.refresh, scope: d.scope ?? read()?.scope, expires: Date.now() + d.expires_in * 1000 }));
  return d.access_token;
}

let refreshing = null;
export async function token(force = false) {
  const t = read();
  if (!t) throw new Error('Connect Spotify first.');
  if (!force && Date.now() < t.expires - 60_000) return t.access;
  refreshing ??= tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh }).finally(() => { refreshing = null; });
  return refreshing;
}
