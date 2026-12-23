import { Store } from './store.js';
import { Queue } from './queue.js';
import { Engine } from './engine.js';
import { MAX_NAMES, canListen, defaultLang, languages, listen, splitNames } from './names.js';
import { MAX_FADE, MIXES, mixOf, ownSound } from './transitions.js';
import { clamp, esc, fmt, parseTime, uid } from './util.js';
import { icon } from './icons.js';
import { SpotifySource, parseSpotify } from './sources/spotify.js';
import { YouTubeSource, parseYouTube } from './sources/youtube.js';
import { UNKNOWN, fromFile, fullClip, toFile } from './transfer.js';
import * as auth from './sources/spotify-auth.js';

const root = document.getElementById('root');
const $ = (sel) => root.querySelector(sel);
const cover = (src, alt = '') => (src ? `<img class="cover" src="${esc(src)}" alt="${alt}" decoding="sync" draggable="false">` : `<span class="cover blank">${icon('note')}</span>`);
const btn = (act, ic, label, extra = '') => `<button class="icon" data-act="${act}" aria-label="${esc(label)}" title="${esc(label)}" ${extra}>${icon(ic)}</button>`;

const TEXT = {
  spotify: { find: 'What do you want to trim? Type a song, or paste a link', icon: 'search', hint: 'Results show up as you type. Album links work too.', list: 'Paste a Spotify playlist or album link', open: 'Open in Spotify' },
  youtube: { find: 'Paste a YouTube link', icon: 'link', hint: 'The song opens as soon as you paste it.', list: 'Paste a YouTube playlist link', open: 'Open on YouTube' },
};

// Home's genre tiles: label, search words, colour.
const MOODS = [
  ['Soundtracks', 'epic movie soundtrack', '#8c4a16'], ['Bollywood', 'bollywood hits', '#b0255f'], ['Pop', 'pop hits', '#1c6fb8'], ['Hip-hop', 'hip hop hits', '#a5432a'],
  ['Lo-fi', 'lofi beats', '#5a5aa8'], ['Workout', 'workout motivation', '#54651a'], ['Anime', 'anime opening', '#8b2fa8'], ['Rock', 'rock classics', '#a02222'],
  ['Electronic', 'edm hits', '#0f7568'], ['Punjabi', 'punjabi hits', '#a35c0c'], ['Romance', 'love songs', '#96316b'], ['Classical', 'classical piano', '#46607a'],
];

let app = null; // the open section

/* ---------- start screen, routing ---------- */

function showStart() {
  leave();
  document.title = 'Trimit';
  root.innerHTML = `
    <main class="start">
      <header><h1>Keep only the best part.</h1><p>Trim songs down to the bits you love and play them back to back. Where's your music?</p></header>
      <div class="choices">
        <button class="choice" data-go="spotify" data-source="spotify"><b>Spotify</b>
          <ul><li>Search by name or paste a link</li><li>No video, no ads</li><li>Needs Premium and a one-time setup</li></ul>
          <span class="go">Use Spotify <i>${icon('play')}</i></span></button>
        <button class="choice" data-go="youtube" data-source="youtube"><b>YouTube</b>
          <ul><li>Paste any video link</li><li>Nothing to set up</li><li>Small video in the corner, ads possible</li></ul>
          <span class="go">Use YouTube <i>${icon('play')}</i></span></button>
      </div>
    </main>`;
  root.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => { location.hash = b.dataset.go; }; });
}

function showSetup(error = '') {
  leave();
  document.title = 'Connect Spotify · Trimit';
  root.innerHTML = `
    <main class="start" data-source="spotify"><form class="setup">
      <h1>Connect Spotify</h1>
      <p class="dim">You only do this once. You need Spotify Premium.</p>
      <ol>
        <li>Open <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener">Spotify's developer dashboard</a>, log in and choose <b>Create app</b>.</li>
        <li>Use any name and description. For <b>Redirect URI</b>, paste <code>${esc(auth.REDIRECT)}</code></li>
        <li>Tick <b>Web API</b> and <b>Web Playback SDK</b>, then save.</li>
        <li>Copy the app's <b>Client ID</b> and paste it here. Leave the client secret alone.</li>
      </ol>
      <label class="vh" for="cid">Client ID</label>
      <input class="field" id="cid" placeholder="Client ID" autocomplete="off" spellcheck="false" value="${esc(auth.clientId())}">
      <p class="err" role="alert" style="margin-top:8px">${esc(error)}</p>
      <div class="row"><button class="btn accent">Connect</button><button type="button" class="btn ghost">Back</button></div>
    </form></main>`;
  $('.ghost').onclick = () => { location.hash = ''; };
  $('form').onsubmit = (e) => {
    e.preventDefault();
    const id = $('#cid').value.trim();
    if (/^[0-9a-f]{32}$/i.test(id)) auth.login(id);
    else $('.err').textContent = 'A Client ID is 32 letters and numbers. Check that you copied all of it.';
  };
}

function leave() { app?.destroy(); app = null; }

function route() {
  const source = location.hash.slice(1);
  if (source === 'spotify') return auth.loggedIn() ? open('spotify') : showSetup();
  if (source === 'youtube') return open('youtube');
  showStart();
}

function open(name) {
  leave();
  app = new Section(name);
}

/* ---------- toast ---------- */

let toastTimer;
function toast(message, action) {
  const t = document.getElementById('toast');
  t.textContent = message;
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.onclick = () => { action.run(); t.classList.remove('show'); };
    t.append(b);
  }
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), action ? 7000 : 5000);
}

/* ---------- one section: Spotify or YouTube ---------- */

class Section {
  constructor(name) {
    this.name = name;
    this.text = TEXT[name];
    this.store = new Store(name);
    this.cache = new Map(); // recent searches
    this.queue = new Queue();
    this.view = { page: 'home', id: this.store.playlists[0].id };
    this.chip = 'all';
    this.opened = new Set(); // shelves showing everything
    this.failures = 0;
    this.off = new AbortController();
    document.title = `Trimit · ${name === 'spotify' ? 'Spotify' : 'YouTube'}`;

    root.innerHTML = `
      <div class="app" data-source="${name}">
        <header class="topbar">
          ${btn('side', 'panel', 'Hide sidebar')}<strong class="logo">Trimit</strong>
          ${btn('nav-back', 'back', 'Go back')}${btn('nav-fwd', 'fwd', 'Go forward')}
          <button class="round" data-act="home" aria-label="Home" title="Home">${icon('home')}</button>
          <button class="round" data-act="add" aria-label="Find a song" title="Find a song">${icon('search')}</button>
          <button class="round me" popovertarget="menu" aria-label="Account menu" title="Account">${icon('user')}</button>
          <div id="menu" popover>
            <button data-act="switch">${icon('swap')} Switch to ${name === 'spotify' ? 'YouTube' : 'Spotify'}</button>
            ${name === 'spotify' ? `<button data-act="logout">${icon('logout')} Disconnect Spotify</button>` : ''}
          </div>
        </header>
        <nav class="side" aria-label="Your playlists">
          <div class="head">${name === 'spotify' ? `<button class="lib" data-act="wide">${icon('library')}${icon('expand')}<span>Your playlists</span></button>` : `<span class="lib">${icon('library')}<span>Your playlists</span></span>`}
            <div class="tray">${btn('import', 'import', 'Import a playlist')}${btn('new-list', 'plus', 'New playlist')}</div></div>
          <div class="lists"></div>
          ${name === 'youtube' ? '<div class="video"></div>' : ''}
        </nav>
        <main class="main"></main>
        <footer class="bar">
          <div class="now"></div>
          <div class="ctl">
            <div class="btns">${btn('shuffle', 'shuffle', 'Shuffle')}${btn('prev', 'prev', 'Previous')}<button class="pp" data-act="toggle" aria-label="Play">${icon('play')}</button>${btn('next', 'next', 'Next')}${btn('repeat', 'repeat', 'Repeat')}</div>
            <div class="prog num"><span class="t0">0:00</span><input type="range" class="seek" min="0" max="1000" value="0" aria-label="Position in this part"><span class="t1">0:00</span></div>
          </div>
          <div class="extra">
            <label class="fade" title="How long the Fade transition lasts">Fade <input type="range" class="fadein" min="0" max="8" step="0.5"> <span class="fadev num"></span></label>
            ${btn('mute', 'volume', 'Mute')}<label title="Volume"><input type="range" class="vol" min="0" max="100" aria-label="Volume"></label>
          </div>
        </footer>
        <div id="pop" popover></div>
        <dialog></dialog>
      </div>`;

    this.source = name === 'spotify' ? new SpotifySource() : new YouTubeSource($('.video'));
    this.engine = new Engine(this.source, this.store.settings);
    const on = (type, fn) => this.engine.addEventListener(type, fn);
    on('change', () => this.paint());
    on('tick', () => { if (this.engine.playing && Date.now() - (this.savedAt ?? 0) > 2000) { this.savedAt = Date.now(); this.saveUi(true); } });
    on('started', () => { this.failures = 0; if (this.engine.mode === 'queue') this.store.played(this.queue.playlistId, this.engine.item.id); });
    on('ended', () => this.step(true));
    on('fail', ({ detail }) => this.failed(detail));
    on('duration', ({ detail }) => this.learnDuration(detail));

    const signal = this.off.signal;
    const el = $('.app');
    el.addEventListener('click', (e) => this.click(e), { signal });
    el.addEventListener('submit', (e) => this.submit(e), { signal });
    el.addEventListener('input', (e) => this.input(e), { signal });
    el.addEventListener('change', (e) => this.changed(e), { signal });
    for (const type of ['dragstart', 'dragover', 'drop', 'dragend']) el.addEventListener(type, (e) => this.drag(e), { signal });
    el.addEventListener('pointerdown', (e) => this.trimDown(e), { signal });
    // Pointing at a transition names it; moving away goes back to the chosen one.
    for (const type of ['pointerover', 'focusin']) el.addEventListener(type, (e) => {
      if (!e.target.closest('#pop.mixes')) return;
      this.nameMix((e.target.closest('[data-mix]') ?? $('#pop [aria-pressed=true]')).dataset.mix);
    }, { signal });
    document.addEventListener('keydown', (e) => this.key(e), { signal });

    $('.vol').value = this.store.settings.volume * 100;
    $('.fadein').value = this.store.settings.fade;
    this.source.connect().catch((e) => this === app && toast(e.message));
    this.hist = [this.view];
    this.at = 0;
    this.restore();
    this.hist = [this.view];
    $('.app').classList.toggle('wide', name === 'youtube' || this.store.settings.wide !== false);
    $('.app').classList.toggle('shut', !!this.store.settings.shut);
    if (name === 'spotify') this.loadAccount(); else this.loadDiscover();
    addEventListener('pagehide', () => this.saveUi(true), { signal });
    this.render();
    const frame = () => {
      if (this.engine.playing) this.paintTime();
      this.raf = requestAnimationFrame(frame);
    };
    frame();
  }

  /* ----- picking up where you left off ----- */

  saveUi(now = false) {
    clearTimeout(this.uiTimer);
    if (!now) return void (this.uiTimer = setTimeout(() => this.saveUi(true), 250));
    const { clip, ...view } = this.view, { engine } = this;
    const live = engine.mode === 'queue' ? engine : this.resumeItem;
    this.store.saveUi({
      view: { ...view, clipId: clip?.id }, q: this.q, many: this.many,
      now: live?.item ? { list: this.queue.playlistId, clip: live.item.id, pos: live.pos } : null,
    });
  }

  restore() {
    const { view, now, q, many } = this.store.loadUi();
    this.q = q ?? '';
    this.many = many ?? '';
    const p = now && this.store.playlist(now.list), item = p?.clips.find((c) => c.id === now.clip);
    if (item) {
      this.queue.start(p.id, p.clips.map((c) => c.id), item.id, this.store.settings.shuffle);
      this.engine.show(item, clamp(now.pos, item.start, item.end - 0.2));
    }
    if (!view || !this.store.playlist(view.id)) return;
    if (view.page !== 'trim') this.view = { page: view.page, id: view.id, album: view.album };
    else if (view.song && this.store.playlist(view.listId)) {
      this.view = { ...view, clip: this.store.playlist(view.listId).clips.find((c) => c.id === view.clipId) ?? null };
    }
  }

  destroy() {
    this.mic?.abort();
    this.saveUi(true);
    cancelAnimationFrame(this.raf);
    clearTimeout(this.findTimer);
    this.off.abort();
    this.engine.destroy();
    this.source.destroy();
  }

  get list() { return this.store.playlist(this.view.id); }
  get liveId() { return this.engine.mode === 'queue' ? this.engine.item?.id : null; }

  /* ----- drawing ----- */

  render() {
    this.renderLists();
    ({ home: () => this.renderHome(), playlist: () => this.renderPlaylist(), add: () => this.renderAdd(), import: () => this.renderImport(), trim: () => this.renderTrim() })[this.view.page]();
    this.paint();
  }

  go(view, { replace = false } = {}) {
    if (replace) this.hist[this.at] = view;
    else { this.hist.splice(++this.at, Infinity, view); }
    this.enter(view);
  }

  enter(view) {
    if (this.view.page === 'trim' && view.page !== 'trim') this.closeTrim();
    else if (this.view.page !== 'trim' && view.page === 'trim') {
      this.resumeItem = this.engine.mode === 'queue' && this.engine.item ? { item: this.engine.item, pos: this.engine.pos } : null;
      this.engine.pause();
    }
    this.mic?.abort();
    this.view = view;
    this.render();
    $('.main').scrollTop = 0;
  }

  // Nearest page in that direction whose playlist still exists.
  near(dir) {
    let i = this.at + dir;
    while (this.hist[i] && !this.store.playlist(this.hist[i].id)) i += dir;
    return this.hist[i] ? i : -1;
  }

  travel(dir) {
    const i = this.near(dir);
    if (i < 0) return dir < 0 && this.view.page !== 'home' && this.go({ page: 'home', id: this.view.id }, { replace: true });
    this.at = i;
    this.enter(this.hist[i]);
  }

  renderLists() {
    $('.lists').innerHTML = this.store.playlists.map((p) => `
      <button class="list${p.id === this.view.id && this.view.page === 'playlist' ? ' sel' : ''}" data-act="open-list" data-id="${p.id}" title="${esc(p.name)}">${art(p)}
        <span class="cut"><span class="name cut">${esc(p.name)}</span><span class="sub dim">${count(p)}</span></span></button>`).join('');
  }

  renderPlaylist() {
    const p = this.list;
    const total = p.clips.reduce((n, c) => n + (c.end < UNKNOWN ? c.end - c.start : 0), 0);
    $('.main').innerHTML = `
      <header class="hero">${art(p)}<div>Playlist<h1>${esc(p.name)}</h1><p>${count(p)}${total ? `, ${fmt(total)}` : ''}</p></div></header>
      <div class="body">
        <div class="tools">
          <button class="playbig" data-act="play-list" aria-label="Play playlist" ${p.clips.length ? '' : 'disabled'}>${icon('play')}</button>
          ${btn('shuffle', 'shuffle', 'Shuffle')}${btn('rename', 'edit', 'Rename playlist')}${btn('export', 'export', 'Export playlist as a file', p.clips.length ? '' : 'disabled')}${btn('del-list', 'trash', 'Delete playlist')}
          <button class="btn" data-act="add">${icon('plus')} Add a part</button>
        </div>
        ${p.clips.length ? `
          <div class="cols"><span>#</span><span>Title</span><span>Part</span><span title="Length" style="display:grid;justify-items:end">${icon('clock')}</span><span></span></div>
          <ol class="clips">${p.clips.map((c, i) => this.rowHtml(c, i) + (i < p.clips.length - 1 ? this.gapHtml(c) : '')).join('')}</ol>`
      : `<div class="empty"><h2>No parts yet</h2><p class="dim">Pick a song, mark the bit you love, and it lands here.</p><div class="pair"><button class="btn accent" data-act="add">${icon('search')} Find a song</button><button class="btn soft" data-act="import">${icon('import')} Import a playlist</button></div></div>`}
      </div>`;
    this.tint(p.clips[0]?.song.cover);
  }

  tint(src) {
    const view = this.view;
    tintFrom(src).then((c) => { if (this === app && this.view === view) $('.main').style.setProperty('--tint', c); });
  }

  /* ----- home ----- */

  renderHome() {
    const { playlists } = this.store, { chip } = this, sp = this.name === 'spotify';
    const recent = this.store.recentParts();
    const all = playlists.flatMap((p) => p.clips.map((clip) => ({ p, clip })));
    const cuts = all.filter(({ clip }) => !clip.full).reverse(), cutIds = new Set(cuts.map(({ clip }) => clip.song.id));
    const songs = [...new Map(cuts.map(({ clip }) => [clip.song.id, clip.song])).values()];
    const waiting = [...new Map(all.filter(({ clip }) => clip.full && !cutIds.has(clip.song.id)).map(({ clip }) => [clip.song.id, clip.song])).values()];
    const show = (...chips) => chips.includes(chip);
    const chips = [['all', 'All'], ['lists', 'Playlists'], ['parts', 'Parts'], ...(sp ? [['spotify', 'From Spotify']] : [])];

    const lists = playlists.map((p) => this.tile({ live: `list:${p.id}`, open: `data-act="open-list" data-id="${p.id}"`, play: p.clips.length ? `data-act="play-id" data-id="${p.id}"` : '', art: art(p), name: p.name }));
    const partTiles = recent.map(({ p, clip }) => this.tile({ live: `clip:${clip.id}`, open: `data-act="play-part" data-list="${p.id}" data-id="${clip.id}"`, play: `data-act="play-part" data-list="${p.id}" data-id="${clip.id}"`, art: cover(clip.song.cover), name: clip.song.title }));
    const tiles = [...lists.slice(0, Math.max(4, 8 - partTiles.length)), ...partTiles].slice(0, 8);

    const part = ({ p, clip }) => this.card({ live: `clip:${clip.id}`, act: `data-act="play-part" data-list="${p.id}" data-id="${clip.id}"`, art: cover(clip.song.cover), name: clip.song.title, sub: range(clip), ic: 'play' });
    const song = (s, i, from) => this.card({ act: `data-act="cut" data-from="${from}" data-i="${i}"`, art: cover(s.cover), name: s.title, sub: s.artist, ic: 'cut' });
    this.shelfSongs = { mine: songs, waiting, top: this.account?.top ?? [], recent: this.account?.recent ?? [] };

    const h = [];
    if (show('all')) h.push(`<div class="tiles">${tiles.join('')}</div>`);
    if (show('lists')) h.push(`<div class="grid">${playlists.map((p) => this.card({ live: `list:${p.id}`, act: `data-act="open-list" data-id="${p.id}"`, art: art(p), name: p.name, sub: count(p) })).join('')}
      ${this.card({ act: 'data-act="new-list"', art: `<span class="cover blank">${icon('plus')}</span>`, name: 'New playlist', sub: 'Start fresh' })}
      ${this.card({ act: 'data-act="import"', art: `<span class="cover blank">${icon('import')}</span>`, name: 'Import a playlist', sub: sp ? 'From Spotify or a file' : 'From YouTube or a file' })}</div>`);
    if (!all.length && show('all', 'parts')) {
      h.push(`<div class="empty first"><h2>Trim your first song</h2><p class="dim">${sp ? 'Search for a song' : 'Paste a YouTube link'}, keep the bit you love, and it shows up here.</p><div class="pair"><button class="btn accent" data-act="add">${icon(this.text.icon)} Find a song</button><button class="btn soft" data-act="import">${icon('import')} Import a playlist</button></div></div>`);
    }
    if (show('all', 'parts')) h.push(this.shelf('again', chip === 'parts' ? 'Your parts' : 'Newest parts', cuts.slice(0, 30).map(part)));
    if (show('all', 'parts')) h.push(this.shelf('waiting', 'Ready to trim', waiting.slice(0, 30).map((s, i) => song(s, i, 'waiting'))));
    if (sp && show('all', 'spotify')) {
      const a = this.account;
      if (a === 'ask') h.push(`<div class="ask"><div><h2>See your Spotify music here</h2><p class="dim">Your top songs, recent plays and albums, ready to trim. Trimit only reads them.</p></div><button class="btn" data-act="allow">Allow</button></div>`);
      else if (!a) h.push(ghosts('Your top songs'));
      else {
        h.push(this.shelf('top', 'Your top songs', a.top.map((s, i) => song(s, i, 'top'))));
        h.push(this.shelf('recent', 'Recently played on Spotify', a.recent.map((s, i) => song(s, i, 'recent'))));
        h.push(this.shelf('albums', 'Your albums', a.albums.map((b, i) => this.card({ act: `data-act="album" data-i="${i}"`, art: cover(b.cover), name: b.title, sub: b.artist }))));
        if (chip === 'spotify' && !a.top.length && !a.recent.length && !a.albums.length) h.push('<p class="dim">Nothing came back from Spotify. Play or save some music there, then reload.</p>');
      }
    }
    if (show('all', 'spotify')) {
      for (const s of this.suggested ?? []) {
        this.shelfSongs[s.id] = s.songs;
        h.push(this.shelf(s.id, esc(s.title), s.songs.map((x, i) => song(x, i, esc(s.id)))));
      }
      if (!this.suggested) h.push(ghosts('Finding songs for you'));
    }
    if (show('all', 'parts')) h.push(this.shelf('mine', 'Trim another part', songs.slice(0, 30).map((s, i) => song(s, i, 'mine'))));
    if (sp && show('all', 'spotify')) h.push(`<section class="shelf"><h2>Browse</h2><div class="moods">${MOODS.map(([label, q, c]) => `<button data-act="mood" data-q="${q}" style="background:${c}">${label}${icon('note')}</button>`).join('')}</div></section>`);
    setHtml($('.main'), `<div class="home"><h1 class="vh">Home</h1><div class="chips">${chips.map(([id, label]) => `<button data-act="chip" data-id="${id}" aria-pressed="${id === chip}">${label}</button>`).join('')}</div>${h.join('')}</div>`, true);
    root.querySelectorAll('.shelf').forEach((el) => {
      const row = el.querySelector('.cards'), more = el.querySelector('.more');
      if (more) more.hidden = !row.classList.contains('all') && row.scrollWidth <= row.clientWidth + 4;
    });
    this.tint((this.engine.item ?? recent[0]?.clip ?? all.at(-1)?.clip)?.song.cover);
  }

  tile({ live, open, play, art: img, name }) {
    return `<div class="tile" data-live="${live}"><button class="open" ${open}>${img}<b>${esc(name)}</b></button>${play ? `<button class="fab" ${play} aria-label="Play ${esc(name)}">${icon('play')}</button>` : ''}</div>`;
  }

  card({ live = '', act, art: img, name, sub, ic }) {
    return `<button class="card" ${act} ${live && `data-live="${live}"`}><span class="pic">${img}${ic ? `<span class="fab" data-ic="${ic}">${icon(ic)}</span>` : ''}</span><b class="cut">${esc(name)}</b><span class="dim cut">${esc(sub)}</span></button>`;
  }

  shelf(id, title, cards) {
    if (!cards.length) return '';
    const all = this.opened.has(id);
    return `<section class="shelf"><header><h2>${title}</h2><button class="more" data-act="more" data-id="${esc(id)}">${all ? 'Show less' : 'Show all'}</button></header><div class="cards${all ? ' all' : ''}">${cards.join('')}</div></section>`;
  }

  async loadAccount() {
    this.account = auth.canReadLibrary() ? null : 'ask';
    this.source.avatar().then((src) => { if (src && this === app) $('.me').innerHTML = `<img src="${esc(src)}" alt="">`; }, () => {});
    if (this.account !== 'ask') {
      this.account = await this.source.library();
      this.refreshHome();
    }
    this.loadDiscover();
  }

  // Songs you might like: seeded by the artists you trim most, then the ones you play most.
  async loadDiscover() {
    const mine = this.store.playlists.flatMap((p) => p.clips.map((c) => c.song));
    const names = [...mine, ...(this.account?.top ?? []), ...(this.account?.recent ?? [])].map((s) => s.lead ?? s.artist.split(', ')[0]).filter(Boolean);
    const score = new Map();
    names.forEach((n, i) => score.set(n, (score.get(n) ?? 0) + (i < mine.length ? 3 : 1)));
    const artists = [...score].sort((a, b) => b[1] - a[1]).map(([n]) => n);
    this.suggested = await this.source.discover(artists, new Set(mine.map((s) => s.id))).catch(() => []);
    this.refreshHome();
  }

  refreshHome() {
    if (this !== app || this.view.page !== 'home') return;
    const { scrollTop } = $('.main');
    this.renderHome();
    this.paint();
    $('.main').scrollTop = scrollTop;
  }

  /* ----- import and export ----- */

  renderImport() {
    const sp = this.name === 'spotify';
    $('.main').innerHTML = `
      <div class="page"><div class="top"><h1>Import a playlist</h1></div>
        <form class="find" data-form="import">${icon('link')}<label class="vh" for="ql">${this.text.list}</label>
          <input class="field" id="ql" placeholder="${this.text.list}" autocomplete="off" spellcheck="false"><button class="btn accent">${icon('import')} Import</button></form>
        <p class="note" role="status">Songs come in full. Play them as they are, or press Trim on the ones you want to cut.</p>
        <label class="drop">${icon('file')}<span><b>Import a Trimit file</b><span class="dim">A playlist you or a friend exported</span></span><input type="file" class="vh" accept=".json,application/json"></label>
        ${sp ? '<div class="theirs"></div>' : ''}
      </div>`;
    if (sp) this.showTheirs();
  }

  async showTheirs() {
    const box = $('.theirs'), draw = (html) => { if (box.isConnected) box.innerHTML = html; };
    if (!auth.canReadPlaylists()) return draw('<div class="ask"><div><h2>Pick from your Spotify playlists</h2><p class="dim">Spotify needs your OK once. Trimit only reads them.</p></div><button class="btn" data-act="allow">Allow</button></div>');
    draw(ghosts('Your Spotify playlists'));
    try {
      this.theirs ??= await this.source.playlists();
      draw(`<section class="shelf"><h2>Your Spotify playlists</h2>${this.theirs.length
        ? `<div class="grid">${this.theirs.map((p, i) => this.card({ act: `data-act="import-one" data-i="${i}"`, art: cover(p.cover), name: p.title, sub: `${p.count} songs`, ic: 'import' })).join('')}</div>` : ''}
        <p class="dim">Only playlists you made or help edit. Spotify doesn't let apps open the others.</p></section>`);
    } catch (e) { draw(`<p class="note err">${esc(e.message)}</p>`); }
  }

  async importFrom(link) {
    if (this.importing) return;
    const view = this.view, note = $('.note');
    this.importing = true;
    $('.page').classList.add('working');
    note.classList.remove('err');
    note.textContent = 'Opening the playlist…';
    $('.main').scrollTo({ top: 0, behavior: 'smooth' });
    try {
      const r = await this.source.importList(link, (n, total) => { note.textContent = `Getting songs: ${n} of ${total}`; });
      if (this !== app) return;
      if (!r.songs.length) throw new Error('No playable songs in that playlist.');
      this.finishImport(r.name, r.songs.map(fullClip), r.skipped, view);
    } catch (e) {
      note.textContent = e.message;
      note.classList.add('err');
    } finally {
      this.importing = false;
      root.querySelector('.working')?.classList.remove('working');
    }
  }

  finishImport(name, clips, skipped, view = this.view) {
    const p = this.store.addPlaylist(name.slice(0, 80), clips);
    if (this.view === view) this.go({ page: 'playlist', id: p.id }, { replace: true }); else this.renderLists();
    toast(`Imported ${name}: ${count(p)}${skipped ? `. ${skipped} couldn't be played, so I left them out` : ''}`);
  }

  exportList() {
    const p = this.list, a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([toFile(this.name, p)], { type: 'application/json' }));
    a.download = `${p.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'playlist'}.trimit.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(`Exported ${p.name}. Anyone with Trimit can import the file.`);
  }

  rowHtml(c, i) {
    const t = esc(c.song.title);
    return `<li class="row-clip" draggable="true" data-id="${c.id}">
      <span class="idx num" title="Drag to reorder"><span class="n">${i + 1}</span><span class="eq"><i></i><i></i><i></i></span>${icon('grip')}</span>
      <button class="song" data-act="play-clip" aria-label="Play ${t}">${cover(c.song.cover)}<span class="cut"><b class="cut">${t}</b><span class="by"><span class="cut">${esc(c.song.artist)}</span><span class="own num">${ownLabel(c)}</span></span></span></button>
      ${c.full ? `<button class="when cutme" data-act="edit" title="Pick the part you want">${icon('cut')} Trim</button>` : `<span class="when num">${range(c)}</span>`}
      <span class="len num">${c.end < UNKNOWN ? fmt(c.end - c.start) : '–'}</span>
      <button class="icon dots" data-act="row-menu" aria-haspopup="true" aria-label="Options for ${t}" title="Options">${icon('dots')}</button></li>`;
  }

  // Between two songs: how the one above hands over to the one below.
  gapHtml(c) {
    const m = mixOf(c.mix);
    return `<li class="gap" data-id="${c.id}"><button data-act="mix-menu" aria-haspopup="true" aria-label="Transition: ${m.name}">${icon(`mix-${m.id}`)}<span>${m.name}</span>${icon('chev')}</button></li>`;
  }

  /* ----- small menus: song options, transitions ----- */

  // Opens under the button, or above it when there's no room. Clicking the button again closes it.
  openPop(el, html, kind) {
    const pop = $('#pop');
    if (this.popFor === el && performance.now() - this.popShut < 250) return;
    pop.innerHTML = html;
    pop.className = kind;
    pop.dataset.id = el.closest('[data-id]').dataset.id;
    pop.showPopover();
    this.popFor = el;
    el.classList.add('open');
    pop.ontoggle = (e) => {
      if (e.newState !== 'closed') return;
      this.popShut = performance.now();
      el.classList.remove('open');
    };
    $('.main').onscroll = () => pop.hidePopover();
    const b = el.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    const up = b.bottom + h + 12 > innerHeight && b.top > h + 12;
    pop.style.left = `${clamp(kind === 'mixes' ? b.left + b.width / 2 - w / 2 : b.right - w, 8, innerWidth - w - 8)}px`;
    pop.style.top = `${up ? b.top - h - 6 : Math.min(b.bottom + 6, innerHeight - h - 8)}px`;
    pop.style.transformOrigin = `${kind === 'mixes' ? 'center' : 'right'} ${up ? 'bottom' : 'top'}`;
    pop.querySelector('[aria-pressed=true], a, input, button:not(:disabled)')?.focus({ focusVisible: false });
  }

  rowMenu(el, c) {
    const { clips } = this.list, i = clips.indexOf(c);
    const item = (act, ic, label, extra = '') => `<button data-act="${act}" ${extra}>${icon(ic)} ${label}</button>`;
    this.openPop(el, `
      ${item('edit', 'cut', c.full ? 'Trim this song' : 'Edit this part')}
      ${item('sound', 'sliders', 'Volume and fades')}
      ${item('dup', 'copy', 'Add another part of it')}
      ${item('move', 'up', 'Move up', `data-d="-1" ${i ? '' : 'disabled'}`)}
      ${item('move', 'down', 'Move down', `data-d="1" ${i < clips.length - 1 ? '' : 'disabled'}`)}
      <a href="${esc(c.song.url)}" target="_blank" rel="noopener" data-act="opened">${icon('open')} ${this.text.open}</a>
      ${item('del', 'trash', 'Remove from playlist', 'class="bad"')}`, 'options');
  }

  // One song's own volume and fades. A transition with fixed fades beats them, so say so and offer a way out.
  soundMenu(el, c) {
    const { clips } = this.list, above = clips[clips.indexOf(c) - 1];
    const slider = (key, label, max, step, value) => `
      <label class="dial"><span>${label}</span><output class="num"></output><input type="range" data-own="${key}" min="0" max="${max}" step="${step}" value="${value}"></label>`;
    const fade = (key, label, from, side) => {
      const m = mixOf(from?.mix), set = m[side];
      return set === null ? slider(key, label, MAX_FADE, 0.5, c[key] ?? this.store.settings.fade)
        : `<div class="dial"><span>${label}</span><span class="num">${secs(set)}</span><p class="dim">Set by ${m.name} ${side === 'in' ? 'before' : 'after'} this song. <button data-act="own-fade" data-from="${from.id}">Use my own</button></p></div>`;
    };
    this.openPop(el, `
      <p class="cut"><b>${esc(c.song.title)}</b></p>
      ${slider('vol', 'Volume', 100, 5, Math.round((c.vol ?? 1) * 100))}
      ${fade('fin', 'Fade in', above, 'in')}
      ${fade('fout', 'Fade out', c, 'out')}
      <div class="foot"><button class="btn" data-act="hear-song" data-end="">${icon('play')} Hear start</button><button class="btn" data-act="hear-song" data-end="1">${icon('play')} Hear end</button></div>
      <div class="foot"><button class="btn soft" data-act="sound-all">Use on every song</button><button class="btn soft" data-act="sound-reset">Reset</button></div>`, 'sound');
    this.paintSound(c);
  }

  paintSound(c) {
    root.querySelectorAll('#pop [data-own]').forEach((el) => {
      const key = el.dataset.own, vol = key === 'vol';
      el.previousElementSibling.textContent = vol ? `${el.value}%` : `${secs(Number(el.value))}${c[key] === undefined ? ' (same as player)' : ''}`;
      fill(el);
    });
    this.labelSound([c]);
  }

  labelSound(clips) {
    for (const c of clips) {
      const own = root.querySelector(`.row-clip[data-id="${c.id}"] .own`);
      if (own) own.textContent = ownLabel(c);
    }
  }

  setSound(clips, sound) {
    for (const c of clips) {
      for (const key of ['vol', 'fin', 'fout']) delete c[key];
      Object.assign(c, sound);
    }
    this.store.save();
    this.labelSound(clips);
  }

  // Play the first or last moments of a song, the way it will sound in the playlist.
  hearSong(clip, atEnd) {
    if (atEnd) return this.hearMix(clip);
    const { clips } = this.list, above = clips[clips.indexOf(clip) - 1];
    this.hearing = null;
    this.queue.start(this.list.id, clips.map((c) => c.id), clip.id, this.store.settings.shuffle);
    this.engine.play(clip, { enter: above ? mixOf(above.mix).id : null });
  }

  mixMenu(el, c) {
    const now = mixOf(c.mix);
    this.openPop(el, `
      <div class="grid8" role="group" aria-label="Transition">${MIXES.map((m) => `<button data-act="mix" data-mix="${m.id}" aria-label="${m.name}: ${m.about}" aria-pressed="${m === now}">${icon(`mix-${m.id}`)}</button>`).join('')}</div>
      <p><b></b><span class="dim"></span></p>
      <div class="foot"><button class="btn" data-act="mix-hear">${icon('play')} Hear it</button><button class="btn soft" data-act="mix-all">Use everywhere</button></div>`, 'mixes');
    this.nameMix(now.id);
  }

  nameMix(id) {
    const m = mixOf(id), [name, about] = root.querySelectorAll('#pop p > *');
    if (name) { name.textContent = m.name; about.textContent = m.about; }
  }

  setMix(clips, id) {
    for (const c of clips) if (id === MIXES[0].id) delete c.mix; else c.mix = id;
    this.store.save();
    const m = mixOf(id);
    for (const c of clips) {
      const b = root.querySelector(`.gap[data-id="${c.id}"] button`);
      if (!b) continue;
      b.innerHTML = `${icon(`mix-${m.id}`)}<span>${m.name}</span>${icon('chev')}`;
      b.ariaLabel = `Transition: ${m.name}`;
    }
    root.querySelectorAll('#pop [data-mix]').forEach((b) => { b.ariaPressed = b.dataset.mix === id; });
    this.nameMix(id);
  }

  // Play the last moments of a part, then on into the one below it, even when shuffling.
  hearMix(clip) {
    const { clips } = this.list, below = clips[clips.indexOf(clip) + 1];
    const end = Math.min(clip.end, clip.song.duration || clip.end);
    if (end >= UNKNOWN) return toast('Play this song once first, so Trimit knows how long it is.');
    this.queue.start(this.list.id, clips.map((c) => c.id), clip.id, this.store.settings.shuffle);
    this.hearing = below && { from: clip.id, to: below.id };
    const { spill, out } = mixOf(clip.mix);
    this.engine.play(clip, { at: Math.max(clip.start, end - 3 - (spill ? 0 : out ?? clip.fout ?? this.store.settings.fade)) });
  }

  // Search takes one song, or several names with commas between them.
  modeHtml(several) {
    return `<div class="chips"><button data-act="several" data-v="" aria-pressed="${!several}">One song</button><button data-act="several" data-v="1" aria-pressed="${several}">Several songs</button></div>`;
  }

  renderAdd() {
    if (this.store.settings.several && !this.view.album) return this.renderMany();
    $('.main').innerHTML = `
      <div class="page"><div class="top"><h1>Find a song</h1></div>
        ${this.modeHtml(false)}
        <form class="find" data-form="find" role="search">${icon(this.text.icon)}<label class="vh" for="q">${this.text.find}</label>
          <input class="field" id="q" placeholder="${this.text.find}" autocomplete="off" spellcheck="false" value="${this.view.album ? '' : esc(this.q)}"><span class="spin"></span></form>
        <p class="note" role="status">${this.text.hint}</p><ul class="found"></ul></div>`;
    $('#q').focus();
    $('#q').select();
    if (this.view.album) this.find(this.view.album);
    else if (this.q && this.name === 'spotify' && !parseSpotify(this.q)) this.find(this.q);
  }

  renderTrim() {
    const { song, clip, listId } = this.view;
    const time = (h, label) => `
      <div class="time"><label for="t-${h}">${label}</label><div>
        <button type="button" class="icon" data-act="nudge" data-h="${h}" data-d="-0.5" aria-label="${label} half a second earlier" title="0.5s earlier">${icon('minus')}</button>
        <input class="num" id="t-${h}" name="${h}" inputmode="decimal" autocomplete="off">
        <button type="button" class="icon" data-act="nudge" data-h="${h}" data-d="0.5" aria-label="${label} half a second later" title="0.5s later">${icon('plus')}</button></div></div>`;
    $('.main').innerHTML = `
      <div class="page"><div class="top"><h1>${clip ? 'Edit part' : 'Pick your part'}</h1></div>
        <div class="trimhead">${cover(song.cover)}<div><h2>${esc(song.title)}</h2><p class="dim">${esc(song.artist)}</p></div></div>
        <form class="editor" data-form="save">
          <div class="chips range" role="group" aria-label="What plays while you trim">
            <button type="button" data-act="t-range" data-whole="" title="Playback stays inside the box">${icon('cut')} Inside the box</button>
            <button type="button" data-act="t-range" data-whole="1" title="Listen anywhere, to find the bit you want">${icon('note')} Whole song</button></div>
          <div class="ruler num"></div>
          <div class="track"><div class="part"></div>
            <div class="handle s" role="slider" tabindex="0" aria-label="Start" data-h="start" aria-valuemin="0"></div>
            <div class="handle e" role="slider" tabindex="0" aria-label="End" data-h="end" aria-valuemin="0"></div>
            <div class="head"><span class="knob num"></span></div></div>
          <div class="transport">
            <button type="button" class="btn soft" data-act="t-start" title="Start the part at the playhead (I)">${icon('markin')} Start here</button>
            <div class="mid">
              <button type="button" class="icon" data-act="jump" data-d="-5" aria-label="Back 5 seconds" title="Back 5s (←)">${icon('back5')}</button>
              <button type="button" class="playbig" data-act="t-play" aria-label="Play" title="Play (Space)">${icon('play')}</button>
              <button type="button" class="icon" data-act="jump" data-d="5" aria-label="Forward 5 seconds" title="Forward 5s (→)">${icon('fwd5')}</button>
            </div>
            <button type="button" class="btn soft" data-act="t-end" title="End the part at the playhead (O)">End here ${icon('markout')}</button>
          </div>
          <div class="times">${time('start', 'Start')}
            <button type="button" class="time listen" data-act="t-preview" title="Hear just this part, with its fades"></button>
            ${time('end', 'End')}</div>
          <p class="err" role="alert"></p>
          <div class="save"><label class="pick">${icon('list')}<span class="vh">Playlist</span><select name="list" ${clip ? 'disabled' : ''}>${this.store.playlists.map((p) => `<option value="${p.id}" ${p.id === listId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
            ${clip ? '' : `<button class="btn soft" name="more" title="Save, then pick another part of this song">${icon('plus')} Save and pick another</button>`}
            <button class="btn accent" name="done">${icon('check')} ${clip ? 'Save changes' : 'Save part'}</button></div>
        </form>
        <p class="keys"><kbd>Space</kbd> play <kbd>I</kbd> start here <kbd>O</kbd> end here <kbd>←</kbd><kbd>→</kbd> jump 5s</p>
      </div>`;
    this.paintTrim();
  }

  paint() {
    if (!$('.app')) return;
    const { item, playing, loading } = this.engine;
    const { shuffle, repeat, fade, volume } = this.store.settings;
    const pp = $('.pp');
    setHtml(pp, icon(playing ? 'pause' : 'play'));
    pp.ariaLabel = playing ? 'Pause' : 'Play';
    $('.app').classList.toggle('busy', loading && playing);
    $('.app').classList.toggle('playing', playing);
    setHtml($('.now'), item ? `${cover(item.song.cover)}<div><b class="cut">${esc(item.song.title)}</b><span class="dim cut" style="display:block">${esc(item.song.artist)}</span></div>` : '');
    root.querySelectorAll('[data-act=shuffle]').forEach((b) => { b.classList.toggle('on', shuffle); b.ariaPressed = shuffle; });
    const r = $('.ctl [data-act=repeat]');
    r.classList.toggle('on', repeat !== 'off');
    setHtml(r, icon(repeat === 'one' ? 'repeat1' : 'repeat'));
    r.title = r.ariaLabel = { off: 'Repeat: off', all: 'Repeat: playlist', one: 'Repeat: this part' }[repeat];
    const m = $('[data-act=mute]');
    setHtml(m, icon(volume ? 'volume' : 'mute'));
    m.title = m.ariaLabel = volume ? 'Mute' : 'Unmute';
    $('.vol').value = volume * 100;
    $('.fadev').textContent = fade ? `${fade}s` : 'off';
    root.querySelectorAll('.row-clip').forEach((el) => el.classList.toggle('live', el.dataset.id === this.liveId));
    const livePlaylist = this.engine.mode === 'queue' && item ? this.queue.playlistId : null;
    root.querySelectorAll('.list').forEach((el) => el.classList.toggle('live', el.dataset.id === livePlaylist));
    root.querySelectorAll('[data-live]').forEach((el) => {
      const [kind, id] = el.dataset.live.split(':');
      const live = !!item && id === (kind === 'list' ? livePlaylist : this.liveId);
      el.classList.toggle('live', live);
      const fab = el.querySelector('.fab');
      if (fab) setHtml(fab, icon(live && playing ? 'pause' : 'play'));
    });
    const side = $('[data-act=side]');
    side.title = side.ariaLabel = $('.app').classList.contains('shut') ? 'Show sidebar' : 'Hide sidebar';
    const lib = $('button.lib');
    if (lib) lib.title = lib.ariaLabel = $('.app').classList.contains('wide') ? 'Shrink your library' : 'Expand your library';
    $('[data-act=home]').classList.toggle('here', this.view.page === 'home');
    $('.topbar [data-act=add]').classList.toggle('here', this.view.page === 'add');
    $('[data-act=nav-back]').disabled = this.near(-1) < 0 && this.view.page === 'home';
    $('[data-act=nav-fwd]').disabled = this.near(1) < 0;
    const big = $('[data-act=play-list]');
    if (big) {
      const on = playing && livePlaylist === this.view.id;
      setHtml(big, icon(on ? 'pause' : 'play'));
      big.ariaLabel = on ? 'Pause' : 'Play playlist';
    }
    $('.video')?.classList.toggle('open', !!item);
    const tp = $('[data-act=t-play]');
    if (tp) {
      root.querySelectorAll('[data-act=t-range]').forEach((b) => { b.ariaPressed = !!b.dataset.whole === !!this.store.settings.whole; });
      const raw = playing && item.raw, preview = playing && !item.raw;
      setHtml(tp, icon(raw ? 'pause' : 'play'));
      tp.ariaLabel = raw ? 'Pause' : 'Play';
      const len = `<b class="num">${fmt(this.view.end - this.view.start, true)}</b>`;
      setHtml($('[data-act=t-preview]'), preview ? `<span>${icon('stop')} Stop</span>${len}` : `<span>${icon('ear')} Preview part</span>${len}`);
      $('[data-act=t-preview]').classList.toggle('active', preview);
    }
    root.querySelectorAll('.vol, .fadein').forEach(fill);
    this.paintTime();
    this.saveUi();
  }

  paintTime() {
    const { item } = this.engine;
    const pos = this.engine.now();
    const len = item ? Math.min(item.end, item.song.duration || item.end) - item.start : 0;
    const at = item ? clamp(pos - item.start, 0, len) : 0;
    const seek = $('.seek');
    if (!this.seeking) {
      setText($('.t0'), fmt(at));
      seek.value = len ? (at / len) * 1000 : 0;
      fill(seek);
    }
    setText($('.t1'), fmt(len));
    seek.disabled = !item;
    if (this.view.page === 'trim') this.paintHead(this.scrub ?? (this.engine.mode === 'preview' && item ? pos : this.view.start));
  }

  paintHead(t) {
    $('.track .head').style.transform = `translateX(${clamp((t / this.trimLength) * 100, 0, 100)}%)`;
    setText($('.knob'), fmt(t));
  }

  // YouTube only tells us a video's length once it starts playing.
  get trimLength() { return this.view.song.duration || Math.max(this.view.end + 30, 240); }

  paintTrim() {
    const v = this.view, len = this.trimLength;
    const pct = (t) => `${clamp((t / len) * 100, 0, 100)}%`;
    $('.part').style.left = pct(v.start);
    $('.part').style.width = `${clamp(((v.end - v.start) / len) * 100, 0, 100)}%`;
    for (const h of ['start', 'end']) {
      const el = $(`.handle[data-h=${h}]`);
      el.style.left = pct(v[h]);
      el.ariaValueNow = v[h].toFixed(1);
      el.ariaValueMax = len.toFixed(1);
      el.ariaValueText = el.dataset.t = fmt(v[h], true);
      const input = $(`[name=${h}]`);
      if (document.activeElement !== input) input.value = fmt(v[h], true);
    }
    const step = [5, 10, 15, 30, 60, 120, 300, 600, 1200, 3600].find((s) => len / s <= 9) ?? 7200;
    const marks = Array.from({ length: Math.floor((len * 0.965) / step) + 1 }, (_, i) => `<span style="left:${pct(i * step)}">${fmt(i * step)}</span>`);
    setHtml($('.ruler'), marks.join('') + (v.song.duration ? '' : '<em>Exact length shows once it plays</em>'));
    this.paint();
  }

  /* ----- playing ----- */

  playClip(listId, clipId) {
    const p = this.store.playlist(listId);
    const id = this.queue.start(listId, p.clips.map((c) => c.id), clipId, this.store.settings.shuffle);
    this.playId(id);
  }

  playList(id) {
    const { clips } = this.store.playlist(id), { engine } = this;
    if (engine.item && engine.mode === 'queue' && this.queue.playlistId === id) engine.toggle();
    else if (clips.length) this.playClip(id, this.store.settings.shuffle ? clips[Math.floor(Math.random() * clips.length)].id : undefined);
  }

  playId(id, enter = null) {
    const clip = this.store.playlist(this.queue.playlistId)?.clips.find((c) => c.id === id);
    if (clip) this.engine.play(clip, { enter });
  }

  step(auto = false) {
    const done = this.engine.item, hear = this.hearing;
    this.hearing = null;
    let id;
    if (auto && hear?.from === done.id && this.queue.order.includes(hear.to)) id = this.queue.current = hear.to;
    else id = this.queue.next({ ...this.store.settings, auto });
    if (id) this.playId(id, auto ? mixOf(done.mix).id : null); else this.engine.finish();
  }

  failed({ error, item }) {
    toast(`${item.song.title}: ${error.message}`);
    if (this.engine.mode !== 'queue') return;
    // Skip a broken part, but don't spin through a playlist where nothing plays.
    if (this.name === 'youtube' && ++this.failures < this.queue.order.length) this.step();
  }

  learnDuration({ song, duration }) {
    for (const p of this.store.playlists) for (const c of p.clips) if (c.song.id === song.id) {
      c.song.duration = duration;
      if (c.start < duration - 1) c.end = Math.min(c.end, duration);
      const len = root.querySelector(`.row-clip[data-id="${c.id}"] .len`);
      if (len) len.textContent = fmt(c.end - c.start);
    }
    song.duration = duration;
    this.store.save();
    const v = this.view;
    if (v.page === 'trim' && v.song.id === song.id) {
      v.song.duration = duration;
      v.end = Math.min(v.end, duration);
      if (v.start >= v.end - 1) v.start = Math.max(0, v.end - 30);
      this.syncPreview();
      this.paintTrim();
    }
  }

  playRaw(at) {
    const { song } = this.view, r = this.trimRange;
    this.engine.play({ id: 'raw', raw: true, song, ...r }, { at: this.inRange(at), mode: 'preview' });
  }

  // Where playback may go while trimming: the green box, or anywhere with "Whole song" on.
  get trimRange() {
    const { start, end, song } = this.view;
    return this.store.settings.whole ? { start: 0, end: song.duration || UNKNOWN } : { start, end };
  }

  // Outside the box? Go to its start, or to its last 3 seconds so you hear how it ends.
  inRange(t) {
    const r = this.trimRange;
    return t < r.start ? r.start : t >= r.end ? Math.max(r.start, r.end - 3) : t;
  }

  // The box changed: keep whatever is playing inside it.
  syncPreview() {
    const { engine } = this, { item } = engine;
    if (engine.mode !== 'preview' || !item) return;
    Object.assign(item, item.raw ? this.trimRange : { start: this.view.start, end: this.view.end });
    const pos = engine.now(), to = clamp(pos, item.start, item.end) === pos && pos < item.end ? pos : pos < item.start ? item.start : Math.max(item.start, item.end - 3);
    if (to !== pos) engine.seek(to);
  }

  openTrim(song, { clip = null, at = 0, listId = this.view.id } = {}) {
    const start = clip?.start ?? at;
    const end = (clip?.full ? null : clip?.end) ?? (song.duration ? Math.min(start + 30, song.duration) : start + 30);
    this.go({ page: 'trim', id: listId, listId, song: { ...song }, clip, start, end });
  }

  // Leaving the trim page: put the player bar back on the playlist part it was on.
  closeTrim() {
    if (this.engine.mode === 'preview') {
      const r = this.resumeItem;
      const item = r && this.store.playlist(this.queue.playlistId)?.clips.find((c) => c.id === r.item.id);
      this.engine.show(item ?? null, item ? clamp(r.pos, item.start, item.end - 0.2) : 0);
    }
    this.resumeItem = null;
  }

  // push: move the other edge out of the way instead of stopping at it.
  setTrim(which, t, { seek = false, push = false } = {}) {
    const v = this.view, max = v.song.duration || Infinity;
    if (push && which === 'start' && t > v.end - 1) v.end = Math.min(t + 30, max);
    if (push && which === 'end' && t < v.start + 1) v.start = Math.max(0, t - 30);
    if (which === 'start') v.start = clamp(t, 0, v.end - 1);
    else v.end = clamp(t, v.start + 1, max);
    if (!this.held) this.syncPreview(); // mid-drag, wait for the release
    this.paintTrim();
    if (seek && which === 'start' && this.engine.mode === 'preview' && this.engine.item?.raw) this.engine.seek(v.start);
  }

  jump(d) {
    const { engine } = this;
    if (engine.mode === 'preview' && engine.item?.raw) engine.seek(engine.pos + d);
    else this.playRaw(this.view.start + d);
    this.paintTime();
  }

  syncQueue(listId) {
    if (listId === this.queue.playlistId) this.queue.sync(this.store.playlist(listId).clips.map((c) => c.id), this.store.settings.shuffle);
  }

  removeClip(id) {
    const p = this.list;
    const i = p.clips.findIndex((c) => c.id === id);
    const wasLive = id === this.liveId;
    if (wasLive) {
      if (this.engine.playing && p.clips.length > 1) this.step();
      else this.engine.show(null);
    }
    const [clip] = p.clips.splice(i, 1);
    this.store.save();
    this.syncQueue(p.id);
    this.render();
    toast(`Removed ${clip.song.title}`, { label: 'Undo', run: () => {
      if (!this.store.playlist(p.id)) return;
      p.clips.splice(i, 0, clip);
      this.store.save();
      this.syncQueue(p.id);
      if (this.view.page === 'playlist') this.render(); else this.renderLists();
    } });
  }

  removeList() {
    const p = this.list, i = this.store.playlists.indexOf(p);
    if (this.queue.playlistId === p.id) { this.engine.show(null); this.queue = new Queue(); }
    this.store.playlists.splice(i, 1);
    if (!this.store.playlists.length) this.store.addPlaylist('My best parts');
    this.store.save();
    this.go({ page: 'playlist', id: this.store.playlists[Math.max(0, i - 1)].id }, { replace: true });
    toast(`Deleted ${p.name}`, { label: 'Undo', run: () => {
      this.store.playlists.splice(i, 0, p);
      this.store.save();
      if (this.view.page === 'playlist') this.go({ page: 'playlist', id: p.id }); else this.renderLists();
    } });
  }

  askName(title, value, done) {
    const d = $('dialog');
    d.innerHTML = `<form method="dialog"><h2>${title}</h2><label class="vh" for="nm">Name</label><input class="field" id="nm" maxlength="80" autocomplete="off" value="${esc(value)}">
      <div class="save"><button type="button" class="btn ghost">Cancel</button><button class="btn accent">Save</button></div></form>`;
    d.querySelector('.ghost').onclick = () => d.close();
    d.querySelector('form').onsubmit = (e) => {
      e.stopPropagation();
      const name = d.querySelector('input').value.trim();
      if (name) done(name); else e.preventDefault();
    };
    d.showModal();
    d.querySelector('input').select();
  }

  /* ----- events ----- */

  click(e) {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const { store, engine, view } = this;
    const id = el.closest('.row-clip, .gap, #pop')?.dataset.id;
    const clip = id && this.list.clips.find((c) => c.id === id);
    const opener = this.popFor;
    if (el.closest('#pop.options')) $('#pop').hidePopover();
    const acts = {
      switch: () => { location.hash = ''; },
      logout: () => { auth.logout(); showSetup(); },
      toggle: () => (engine.item ? engine.toggle() : this.list.clips.length && this.playClip(view.id)),
      next: () => (engine.mode === 'queue' && engine.item) && this.step(),
      prev: () => {
        if (!engine.item) return;
        if (engine.mode === 'preview' || engine.pos - engine.item.start > 3) engine.seek(engine.item.start);
        else this.playId(this.queue.prev(store.settings));
      },
      shuffle: () => {
        store.settings.shuffle = !store.settings.shuffle;
        const p = store.playlist(this.queue.playlistId);
        if (p) this.queue.setShuffle(p.clips.map((c) => c.id), store.settings.shuffle);
        store.save(); this.paint();
      },
      repeat: () => {
        store.settings.repeat = { off: 'all', all: 'one', one: 'off' }[store.settings.repeat];
        store.save(); this.paint();
      },
      'open-list': () => { this.go({ page: 'playlist', id: el.dataset.id }); },
      'new-list': () => this.askName('New playlist', `Playlist ${store.playlists.length + 1}`, (n) => { this.go({ page: 'playlist', id: store.addPlaylist(n).id }); }),
      rename: () => this.askName('Rename playlist', this.list.name, (n) => { this.list.name = n; store.save(); this.render(); }),
      'del-list': () => this.removeList(),
      'play-list': () => this.playList(view.id),
      'play-id': () => this.playList(el.dataset.id),
      'play-part': () => (el.dataset.id === this.liveId ? engine.toggle() : this.playClip(el.dataset.list, el.dataset.id)),
      home: () => (view.page === 'home' ? $('.main').scrollTo({ top: 0, behavior: 'smooth' }) : this.go({ page: 'home', id: view.id })),
      'nav-back': () => this.travel(-1),
      'nav-fwd': () => this.travel(1),
      wide: () => { store.settings.wide = $('.app').classList.toggle('wide'); store.save(); this.paint(); },
      side: () => { store.settings.shut = $('.app').classList.toggle('shut'); store.save(); this.paint(); },
      several: () => {
        store.settings.several = !!el.dataset.v;
        store.save();
        if (el.dataset.v && !this.many && /,/.test(this.q)) this.many = this.q;
        this.render();
      },
      mic: () => this.toggleMic(),
      'pick-one': () => this.pickOne(el.closest('.group'), Number(el.dataset.i)),
      'rename-one': () => this.renameOne(el.closest('.group'), el.dataset.to),
      'pick-top': () => this.pickTop(),
      'add-many': () => this.addMany(),
      import: () => this.go({ page: 'import', id: view.id }),
      'import-one': () => this.importFrom(this.theirs[el.dataset.i].url),
      export: () => this.exportList(),
      mood: () => { store.settings.several = false; this.q = el.dataset.q; this.go({ page: 'add', id: view.id }); },
      chip: () => { this.chip = el.dataset.id; this.render(); },
      more: () => { const s = this.opened; if (!s.delete(el.dataset.id)) s.add(el.dataset.id); const { scrollTop } = $('.main'); this.render(); $('.main').scrollTop = scrollTop; },
      cut: () => {
        const song = this.shelfSongs[el.dataset.from][el.dataset.i];
        // An imported full song: trim it where it sits, rather than adding a second copy.
        const p = el.dataset.from === 'waiting' && store.playlists.find((x) => x.clips.some((c) => c.full && c.song.id === song.id));
        this.openTrim(song, p ? { clip: p.clips.find((c) => c.full && c.song.id === song.id), listId: p.id } : {});
      },
      album: () => this.go({ page: 'add', id: view.id, album: this.account.albums[el.dataset.i].url }),
      allow: () => auth.login(auth.clientId()),
      'play-clip': () => (id === this.liveId ? engine.toggle() : this.playClip(view.id, id)),
      add: () => (view.page === 'add' && !view.album ? $('#q, #qm').select() : this.go({ page: 'add', id: view.id })),
      edit: () => this.openTrim(clip.song, { clip }),
      dup: () => this.openTrim(clip.song, { at: Math.min(clip.end, Math.max(0, (clip.song.duration || Infinity) - 5)) }),
      del: () => this.removeClip(id),
      move: () => this.moveClip(id, this.list.clips.indexOf(clip) + Number(el.dataset.d)),
      'row-menu': () => this.rowMenu(el, clip),
      'mix-menu': () => this.mixMenu(el, clip),
      sound: () => { this.popFor = null; this.soundMenu(opener, clip); },
      'hear-song': () => this.hearSong(clip, !!el.dataset.end),
      'own-fade': () => {
        this.setMix([this.list.clips.find((c) => c.id === el.dataset.from)], MIXES[0].id);
        this.popFor = null;
        this.soundMenu(opener, clip);
      },
      'sound-all': () => {
        const { clips } = this.list, before = clips.map((c) => [c, ownSound(c)]);
        this.setSound(clips, ownSound(clip));
        toast('Every song here now has this volume and these fades', { label: 'Undo', run: () => before.forEach(([c, sound]) => this.setSound([c], sound)) });
      },
      'sound-reset': () => { this.setSound([clip], {}); this.popFor = null; this.soundMenu(opener, clip); },
      mix: () => this.setMix([clip], el.dataset.mix),
      'mix-all': () => { this.setMix(this.list.clips, mixOf(clip.mix).id); toast(`${mixOf(clip.mix).name} is now between every song here`); },
      'mix-hear': () => this.hearMix(clip),
      pick: () => { const s = this.found.songs[el.dataset.i]; this.openTrim(s, { at: this.found.at }); },
      nudge: () => this.setTrim(el.dataset.h, view[el.dataset.h] + Number(el.dataset.d), { seek: true }),
      jump: () => this.jump(Number(el.dataset.d)),
      mute: () => {
        const s = store.settings;
        if (s.volume) { this.unmuted = s.volume; s.volume = 0; } else s.volume = this.unmuted ?? 0.8;
        store.save(); this.paint();
      },
      't-play': () => (engine.mode === 'preview' && engine.item?.raw ? engine.toggle() : this.playRaw(view.start)),
      't-range': () => { store.settings.whole = !!el.dataset.whole; store.save(); this.syncPreview(); this.paint(); },
      't-start': () => { if (this.markable()) this.setTrim('start', engine.now(), { push: true }); },
      't-end': () => { if (this.markable()) this.setTrim('end', engine.now(), { push: true }); },
      't-preview': () => {
        if (engine.playing && !engine.item.raw) return engine.pause();
        engine.play({ id: 'preview', song: view.song, start: view.start, end: view.end, ...ownSound(view.clip) }, { mode: 'preview' });
      },
    };
    acts[el.dataset.act]?.();
  }

  /* ----- several songs at once ----- */

  renderMany() {
    const sp = this.name === 'spotify', { playlists } = this.store;
    const say = sp ? 'Dune, Duet, Kiss the Ring' : 'Paste YouTube links with a comma between each';
    this.names = [];
    this.picks = new Map(); // name -> chosen song
    $('.main').innerHTML = `
      <div class="page"><div class="top"><h1>Find several songs</h1></div>
        ${this.modeHtml(true)}
        <form class="find many" data-form="many" role="search"><label class="vh" for="qm">Song names with commas between them</label>
          <textarea class="field" id="qm" rows="2" placeholder="${say}" autocomplete="off" spellcheck="false">${esc(this.many)}</textarea>
          ${sp && canListen ? `<button type="button" class="mic" data-act="mic" aria-label="Say the names" title="Say the names">${icon('mic')}</button>` : ''}</form>
        <p class="note" role="status"></p>
        ${sp && canListen ? `<label class="accent-pick">${icon('mic')} I speak <select id="lang">${languages(this.lang).map(([id, label]) => `<option value="${id}" ${id === this.lang ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>` : ''}
        <div class="groups"></div>
        <div class="pickbar" hidden><button class="btn soft" data-act="pick-top">${icon('check')} Top result for each</button>
          <label class="pick">${icon('list')}<span class="vh">Playlist</span><select id="many-list">${playlists.map((p) => `<option value="${p.id}" ${p.id === this.view.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
          <button class="btn accent" data-act="add-many"></button></div>
      </div>`;
    this.hintMany();
    const box = $('#qm');
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
    if (this.many) this.findMany(this.many);
  }

  get lang() { return this.store.settings.lang ?? defaultLang(); }

  sayMany(msg, bad = false) { const n = $('.note'); if (n) { n.textContent = msg; n.classList.toggle('err', bad); } }

  hintMany() {
    const n = this.names.length, sp = this.name === 'spotify';
    if (this.mic) return this.sayMany('Listening. Say “comma” between songs, and press the mic again when you’re done.');
    if (n > 1) return this.sayMany(`${n} ${sp ? 'names' : 'links'}. Pick the right song for each.`);
    if (n) return this.sayMany(`That's one ${sp ? 'name' : 'link'}. Put a comma before the next one.`);
    this.sayMany(sp ? `Commas are a must: type one between names${canListen ? ', or say “comma” if you use the mic. Your browser turns speech into text, and may send the audio to its maker to do it.' : '.'}`
      : 'Commas are a must. YouTube only lets Trimit open links, not search by name.');
  }

  // Keeps the groups that are still there, so typing on never loses a pick.
  findMany(text) {
    clearTimeout(this.findTimer);
    if (this.view.page !== 'add' || !$('.groups')) return;
    const all = splitNames(text), names = all.slice(0, MAX_NAMES), key = (n) => n.toLowerCase();
    const old = new Map([...$('.groups').children].map((el) => [el.dataset.key, el]));
    this.names = names;
    for (const k of this.picks.keys()) if (!names.some((n) => key(n) === k)) this.picks.delete(k);
    const els = names.map((name) => {
      const had = old.get(key(name));
      if (had) return had;
      const el = document.createElement('section');
      el.className = 'shelf group';
      el.dataset.key = key(name);
      el.dataset.name = name;
      el.innerHTML = `${this.name === 'spotify' ? `<h2><input class="gname" value="${esc(name)}" aria-label="Song name, edit to fix it" title="Click to fix this name" spellcheck="false" autocomplete="off">${icon('edit')}</h2>` : `<h2 class="cut">${esc(name)}</h2>`}
        <p class="others dim"></p><div class="cards">${'<div class="card ghosted"><span class="cover"></span></div>'.repeat(5)}</div>`;
      return el;
    });
    // Guesses can arrive after a row is already up.
    for (const el of els) {
      const others = this.guesses?.get(el.dataset.key) ?? [], p = el.querySelector('.others');
      p.hidden = !others.length;
      setHtml(p, `Or did you say ${others.slice(0, 4).map((o) => `<button data-act="rename-one" data-to="${esc(o)}">${esc(o)}</button>`).join('')}`);
    }
    if (els.some((el, i) => $('.groups').children[i] !== el) || $('.groups').children.length !== els.length) $('.groups').replaceChildren(...els);
    this.hintMany();
    if (all.length > MAX_NAMES) this.sayMany(`That's ${all.length} songs. I'm doing the first ${MAX_NAMES}; add these, then paste the rest.`);
    this.paintPicks();
    this.fillGroups();
  }

  // Three searches at a time, top to bottom.
  async fillGroups() {
    this.groupsBusy ??= 0;
    while (this.groupsBusy < 3) {
      const el = root.querySelector('.group:not([data-state])');
      if (!el) return;
      el.dataset.state = 'busy';
      this.groupsBusy++;
      this.fillGroup(el).finally(() => { this.groupsBusy--; if (this === app) this.fillGroups(); });
    }
  }

  async fillGroup(el) {
    const name = el.dataset.key, shown = el.dataset.name; // links are case-sensitive, so use the original
    const link = this.name === 'youtube' && parseYouTube(shown), body = el.querySelector('.cards');
    const tell = (html) => { body.className = 'dim told'; body.innerHTML = html; el.dataset.state = 'none'; };
    if (this.name === 'youtube' && !link) return tell(`That isn't a link. <a href="https://www.youtube.com/results?search_query=${encodeURIComponent(shown)}" target="_blank" rel="noopener">Look for it on YouTube</a>, then paste the link here.`);
    try {
      const found = this.cache.get(name) ?? await this.source.find(shown);
      if (!link) this.cache.set(name, found);
      if (!found.songs.length) return tell('Nothing found. Try adding the artist.');
      el.songs = found.songs;
      if (link) { el.querySelector('h2').textContent = found.songs[0].title; this.picks.set(name, found.songs[0]); }
      body.innerHTML = found.songs.map((s, i) => this.card({ act: `data-act="pick-one" data-i="${i}" aria-pressed="false"`, art: cover(s.cover), name: s.title, sub: s.artist, ic: 'check' })).join('');
      el.dataset.state = 'done';
      this.paintPicks();
    } catch (e) { tell(esc(e.message)); }
  }

  // Fix one name without retyping the rest.
  renameOne(el, to) {
    const names = splitNames(this.many), i = names.findIndex((n) => n.toLowerCase() === el.dataset.key);
    const name = splitNames(to).join(', ');
    if (i < 0 || !name || name === names[i]) return void (el.querySelector('.gname').value = el.dataset.name);
    // The old name becomes a guess, so a wrong tap can be undone.
    const others = this.guesses?.get(el.dataset.key) ?? [];
    this.guesses = new Map(this.guesses).set(name.toLowerCase(), [names[i], ...others.filter((o) => o !== name)]);
    names[i] = name;
    this.many = $('#qm').value = names.join(', ');
    this.saveUi();
    this.findMany(this.many);
  }

  pickOne(el, i) {
    const k = el.dataset.key, s = el.songs[i];
    if (this.picks.get(k) === s) this.picks.delete(k); else this.picks.set(k, s);
    this.paintPicks();
  }

  pickTop() {
    for (const el of root.querySelectorAll('.group')) if (el.songs && !this.picks.has(el.dataset.key)) this.picks.set(el.dataset.key, el.songs[0]);
    this.paintPicks();
  }

  paintPicks() {
    const bar = $('.pickbar');
    if (!bar) return;
    for (const el of root.querySelectorAll('.group')) {
      const chosen = this.picks.get(el.dataset.key);
      el.querySelectorAll('.card[data-i]').forEach((c) => { c.ariaPressed = el.songs[c.dataset.i] === chosen; });
    }
    const n = this.picks.size, b = bar.querySelector('.accent');
    bar.hidden = !this.names.length;
    b.disabled = !n;
    b.textContent = n ? `Add ${n} song${n === 1 ? '' : 's'}` : 'Pick a song';
  }

  addMany() {
    const p = this.store.playlist($('#many-list').value);
    const songs = this.names.map((n) => this.picks.get(n.toLowerCase())).filter(Boolean);
    p.clips.push(...songs.map(fullClip));
    this.store.save();
    this.syncQueue(p.id);
    this.many = '';
    this.go({ page: 'playlist', id: p.id });
    toast(`Added ${songs.length} song${songs.length === 1 ? '' : 's'}. Press Trim to pick your part of each.`);
  }

  // Music would drown you out, so it pauses while the mic is on.
  toggleMic() {
    if (this.mic) return this.mic.stop();
    const box = $('#qm'), had = box.value.trim().replace(/,$/, ''), { engine } = this;
    const paused = engine.playing ? engine.item : null;
    engine.pause();
    const show = (on) => { const b = $('.mic'); if (b) { b.classList.toggle('on', on); b.title = b.ariaLabel = on ? 'Stop listening' : 'Say the names'; } };
    try {
      const mic = this.mic = listen({
        lang: this.lang,
        onText: (text, guesses) => {
          if (this.mic !== mic || !box.isConnected) return;
          this.guesses = new Map([...(this.guesses ?? []), ...guesses]);
          this.many = box.value = had && text ? `${had}, ${text}` : had || text;
          box.scrollTop = box.scrollHeight;
          clearTimeout(this.findTimer);
          this.findTimer = setTimeout(() => this.findMany(this.many), 900);
        },
        onEnd: (problem) => {
          this.mic = null;
          if (this !== app) return;
          if (paused && engine.item === paused && !engine.playing) engine.toggle();
          show(false);
          if (!box.isConnected) return;
          this.findMany(this.many);
          this.saveUi();
          if (problem) this.sayMany(problem, true);
        },
      });
    } catch { return this.sayMany("Voice didn't start. Try again, or type the names.", true); }
    show(true);
    this.hintMany();
  }

  markable() {
    if (this.engine.mode === 'preview' && this.engine.item) { $('.err').textContent = ''; return true; }
    $('.err').textContent = 'Play the song first, then press this at the right moment.';
    return false;
  }

  // typing: called on every pause in typing, so stay quiet about half-typed links.
  async find(text, typing = false) {
    clearTimeout(this.findTimer);
    const q = text.trim(), view = this.view, turn = (this.turn = {});
    if (view.page !== 'add') return;
    const current = () => this === app && this.view === view && this.turn === turn;
    const say = (msg, bad = false) => { const n = $('.note'); n.textContent = msg; n.classList.toggle('err', bad); };
    const form = $('.find');
    form.classList.remove('wait');
    const link = this.name === 'youtube' ? parseYouTube(q) : parseSpotify(q);
    if (q.length < 2 || (typing && !link && (this.name === 'youtube' || /^(https?:|spotify:)/i.test(q)))) {
      say(this.text.hint);
      $('.found').replaceChildren();
      return;
    }
    form.classList.add('wait');
    try {
      const key = q.toLowerCase();
      const found = (!link && this.cache.get(key)) || await this.source.find(q);
      if (!link) this.cache.set(key, found);
      if (!current()) return;
      this.found = found;
      if (!found.list) {
        this.q = '';
        return this.openTrim(found.songs[0], { at: found.at });
      }
      say(found.songs.length ? (found.name ? `Songs on ${found.name}` : this.text.hint) : 'Nothing found. Try the artist and song name.');
      $('.found').innerHTML = found.songs.map((s, i) => `<li><button data-act="pick" data-i="${i}">${cover(s.cover)}<span class="cut"><b class="cut">${esc(s.title)}</b><span class="dim cut">${esc(s.artist)}</span></span><span class="dim num">${fmt(s.duration)}</span>${icon('plus')}</button></li>`).join('');
      $('.main').scrollTop = 0;
    } catch (error) {
      if (current()) say(error.message, true);
    } finally {
      if (current()) form.classList.remove('wait');
    }
  }

  async submit(e) {
    const kind = e.target.dataset.form;
    if (!kind) return;
    e.preventDefault();
    if (kind === 'find') return this.find($('#q').value);
    if (kind === 'many') return this.findMany($('#qm').value);
    if (kind === 'import') return this.importFrom($('#ql').value);
    const err = $('.err');
    err.textContent = '';
    const v = this.view, f = e.target;
    const start = parseTime(f.start.value), end = parseTime(f.end.value);
    if (start === null || end === null) return void (err.textContent = 'Type times like 1:05 or 65.');
    if (end - start < 1) return void (err.textContent = 'The end has to be at least a second after the start.');
    if (v.song.duration && end > v.song.duration + 1) return void (err.textContent = `This song is only ${fmt(v.song.duration)} long.`);
    const listId = v.clip ? v.listId : f.list.value;
    this.store.putClip(listId, { id: v.clip?.id ?? uid(), song: v.song, start, end, ...(v.clip?.mix && { mix: v.clip.mix }), ...ownSound(v.clip) });
    this.syncQueue(listId);
    if (e.submitter?.name === 'more') {
      this.renderLists();
      toast(`Saved ${fmt(start)} – ${fmt(end)}`);
      const at = Math.min(end, Math.max(0, (v.song.duration || Infinity) - 5));
      Object.assign(v, { song: { ...v.song }, listId, start: at, end: Math.min(at + 30, v.song.duration || Infinity) });
      document.activeElement?.blur();
      this.syncPreview();
      this.paintTrim();
      return;
    }
    if (v.clip && this.engine.mode === 'queue' && this.engine.item?.id === v.clip.id) {
      this.engine.show(this.store.playlist(listId).clips.find((c) => c.id === v.clip.id));
    }
    this.go({ page: 'playlist', id: listId }, { replace: true });
  }

  input(e) {
    const el = e.target, s = this.store.settings;
    if (el.dataset.own) {
      const clip = this.list.clips.find((c) => c.id === $('#pop').dataset.id), key = el.dataset.own;
      if (key !== 'vol') clip[key] = Number(el.value);
      else if (el.value === '100') delete clip.vol;
      else clip.vol = el.value / 100;
      this.paintSound(clip);
    } else if (el.matches('.vol')) { s.volume = el.value / 100; fill(el); }
    else if (el.matches('.fadein')) { s.fade = Number(el.value); this.paint(); }
    else if (el.matches('.seek')) {
      this.seeking = true;
      const { item } = this.engine;
      if (item) setText($('.t0'), fmt((el.value / 1000) * (Math.min(item.end, item.song.duration || item.end) - item.start)));
      fill(el);
    } else if (el.id === 'qm') {
      this.many = el.value;
      this.saveUi();
      clearTimeout(this.findTimer);
      this.findTimer = setTimeout(() => this.findMany(this.many), 600);
    } else if (el.id === 'q') {
      this.q = el.value;
      this.saveUi();
      clearTimeout(this.findTimer);
      this.findTimer = setTimeout(() => this.find(this.q, true), this.name === 'youtube' ? 0 : 300);
    }
  }

  changed(e) {
    const el = e.target;
    if (el.type === 'file') {
      const [file] = el.files;
      el.value = '';
      file?.text().then((text) => { const p = fromFile(this.name, text); this.finishImport(p.name, p.clips, 0); })
        .catch((err) => { const n = $('.note'); if (n) { n.textContent = err.message; n.classList.add('err'); } });
    } else if (el.matches('.gname')) this.renameOne(el.closest('.group'), el.value);
    else if (el.id === 'lang') { this.store.settings.lang = el.value; this.store.save(); this.mic?.stop(); }
    else if (el.matches('.vol, .fadein, [data-own]')) this.store.save();
    else if (el.matches('.seek')) {
      this.seeking = false;
      const { item } = this.engine;
      if (item) this.engine.seek(item.start + (el.value / 1000) * (Math.min(item.end, item.song.duration || item.end) - item.start));
      this.paintTime();
    } else if (this.view.page === 'trim' && (el.name === 'start' || el.name === 'end')) {
      const t = parseTime(el.value);
      $('.err').textContent = t === null ? 'Type times like 1:05 or 65.' : '';
      if (t === null) return;
      this.setTrim(el.name, t, { seek: true, push: true });
      el.value = fmt(this.view[el.name], true);
    }
  }

  key(e) {
    if (e.target.id === 'qm' && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); return this.findMany(e.target.value); }
    if (e.target.closest('input:not([type=range]), textarea, select, dialog') || e.metaKey || e.ctrlKey) return;
    const handle = e.target.closest('.handle');
    const row = e.target.closest('.row-clip');
    const dir = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (handle && dir) {
      e.preventDefault();
      this.setTrim(handle.dataset.h, this.view[handle.dataset.h] + dir * (e.shiftKey ? 5 : 0.1), { seek: true });
    } else if (this.view.page === 'trim' && !e.altKey && (dir || /^[io]$/i.test(e.key)) && e.target.type !== 'range') {
      e.preventDefault();
      if (dir) this.jump(dir * 5); else $(`[data-act=t-${/i/i.test(e.key) ? 'start' : 'end'}]`).click();
    } else if (row && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const i = this.list.clips.findIndex((c) => c.id === row.dataset.id);
      this.moveClip(row.dataset.id, i + (e.key === 'ArrowUp' ? -1 : 1));
      $(`.row-clip[data-id="${row.dataset.id}"] .song`)?.focus();
    } else if (e.key === ' ' && !e.target.closest('button, a')) {
      e.preventDefault();
      if (this.view.page === 'trim') $('[data-act=t-play]').click(); else $('.pp').click();
    }
  }

  moveClip(id, to) {
    if (!this.store.move(this.view.id, id, to)) return;
    this.syncQueue(this.view.id);
    const { scrollTop } = $('.main');
    this.render();
    $('.main').scrollTop = scrollTop;
  }

  drag(e) {
    const row = e.target.closest?.('.row-clip') ?? e.target.closest?.('.gap')?.previousElementSibling;
    const clear = () => root.querySelectorAll('.before, .after').forEach((r) => r.classList.remove('before', 'after'));
    if (e.type === 'dragstart' && row) {
      this.dragging = row.dataset.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', '');
      row.classList.add('drag');
    } else if (e.type === 'dragend') {
      this.dragging = null;
      row?.classList.remove('drag');
      clear();
    } else if (this.dragging && row) {
      e.preventDefault();
      const box = row.getBoundingClientRect();
      const after = e.clientY > box.top + box.height / 2;
      clear();
      if (e.type === 'dragover') return row.classList.add(after ? 'after' : 'before');
      const ids = this.list.clips.map((c) => c.id);
      const from = ids.indexOf(this.dragging);
      let to = ids.indexOf(row.dataset.id) + (after ? 1 : 0);
      if (from < to) to--;
      const id = this.dragging;
      this.dragging = null;
      this.moveClip(id, to);
    }
  }

  // Timeline: drag a handle to trim; press or drag anywhere else to move the playhead.
  trimDown(e) {
    const track = e.target.closest('.track');
    if (!track || e.button || this.held) return;
    this.held = true;
    const box = track.getBoundingClientRect();
    const len = this.trimLength; // fixed for the whole drag
    const at = (ev) => clamp((ev.clientX - box.left) / box.width, 0, 1) * len;
    const handle = e.target.closest('.handle'), which = handle?.dataset.h;
    const slip = which ? at(e) - this.view[which] : 0;
    const move = (ev) => {
      if (which) return this.setTrim(which, at(ev) - slip);
      const r = this.trimRange;
      this.scrub = clamp(at(ev), r.start, Math.min(r.end, len));
      this.paintHead(this.scrub);
    };
    const stop = new AbortController();
    const up = () => {
      stop.abort();
      this.held = false;
      handle?.classList.remove('held');
      if (this.view.page !== 'trim') return;
      if (which) return this.setTrim(which, this.view[which], { seek: true });
      const t = this.inRange(this.scrub);
      this.scrub = null;
      if (this.engine.mode === 'preview' && this.engine.item?.raw) this.engine.seek(t); else this.playRaw(t);
      this.paintTime();
    };
    handle?.classList.add('held');
    track.setPointerCapture(e.pointerId);
    if (!which) move(e);
    const signal = AbortSignal.any([stop.signal, this.off.signal]);
    track.addEventListener('pointermove', move, { signal });
    track.addEventListener('pointerup', up, { signal });
    track.addEventListener('pointercancel', up, { signal });
  }
}

/* ---------- small helpers ---------- */

// A playlist's picture: four covers once it has four different songs, like Spotify.
function art(p) {
  const srcs = [...new Set(p.clips.map((c) => c.song.cover).filter(Boolean))];
  return srcs.length < 4 ? cover(srcs[0]) : `<span class="cover four">${srcs.slice(0, 4).map((s) => cover(s)).join('')}</span>`;
}
const range = (c) => (c.full ? 'Full song' : `${fmt(c.start)} – ${fmt(c.end)}`);
const ghosts = (title) => `<section class="shelf"><h2>${title}</h2><div class="cards">${'<div class="card ghosted"><span class="cover"></span></div>'.repeat(6)}</div></section>`;
const count = (p) => `${p.clips.length} ${p.clips.some((c) => c.full) ? 'song' : 'part'}${p.clips.length === 1 ? '' : 's'}`;
// Touch the page only when something changed: no flicker, no lost clicks.
function setText(el, text) { if (el.textContent !== text) el.textContent = text; }
const drawn = new WeakMap();
function setHtml(el, html, force = false) { if (force || drawn.get(el) !== html) { el.innerHTML = html; drawn.set(el, html); } }
const secs = (n) => (n ? `${n}s` : 'none');
// What a song changed from the player's own settings, for its row.
const ownLabel = ({ vol, fin, fout }) => [vol !== undefined && `${Math.round(vol * 100)}%`, fin !== undefined && `in ${secs(fin)}`, fout !== undefined && `out ${secs(fout)}`].filter(Boolean).join(' · ');
function fill(el) { el.style.setProperty('--v', `${((el.value - el.min) / (el.max - el.min)) * 100}%`); }

// Average cover colour, darkened. Spotify allows reading its covers; YouTube doesn't, so those get a colour from the link.
async function tintFrom(src) {
  if (!src) return '#3b3b3b';
  try {
    if (src.includes('ytimg.com')) throw 0;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = src;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: 8, height: 8 }).getContext('2d');
    c.drawImage(img, 0, 0, 8, 8);
    const d = c.getImageData(0, 0, 8, 8).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < d.length; i++) if (i % 4 < 3) sum[i % 4] += d[i];
    return `rgb(${sum.map((n) => Math.round((n / 64) * 0.75)).join()})`;
  } catch {
    const hue = [...src].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7);
    return `hsl(${hue} 42% 26%)`;
  }
}

/* ---------- boot ---------- */

if (location.hostname === 'localhost') location.replace(location.href.replace('localhost', '127.0.0.1'));
else {
  let loginError = null;
  if (location.pathname === '/callback') {
    try { await auth.finishLogin(new URLSearchParams(location.search)); }
    catch (e) { loginError = e.message; }
    history.replaceState(null, '', '/#spotify');
  }
  addEventListener('hashchange', route);
  if (loginError) showSetup(loginError); else route();
}
