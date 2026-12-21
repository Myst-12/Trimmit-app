import { Store } from './store.js';
import { Queue } from './queue.js';
import { Engine, endOf } from './engine.js';
import { clamp, esc, fmt, parseTime, uid } from './util.js';
import { icon } from './icons.js';
import { SpotifySource, parseSpotify } from './sources/spotify.js';
import { YouTubeSource, parseYouTube } from './sources/youtube.js';
import * as auth from './sources/spotify-auth.js';

const root = document.getElementById('root');
const $ = (sel) => root.querySelector(sel);
const cover = (src, alt = '') => (src ? `<img class="cover" src="${esc(src)}" alt="${alt}" decoding="sync" draggable="false">` : `<span class="cover blank">${icon('note')}</span>`);
const btn = (act, ic, label, extra = '') => `<button class="icon" data-act="${act}" aria-label="${esc(label)}" title="${esc(label)}" ${extra}>${icon(ic)}</button>`;

const TEXT = {
  spotify: { find: 'What do you want to trim? Type a song, or paste a link', icon: 'search', hint: 'Results show up as you type. Album links work too.', open: 'Open in Spotify' },
  youtube: { find: 'Paste a YouTube link', icon: 'link', hint: 'The song opens as soon as you paste it.', open: 'Open on YouTube' },
};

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
    this.view = { page: 'playlist', id: this.store.playlists[0].id };
    this.failures = 0;
    this.off = new AbortController();
    document.title = `Trimit · ${name === 'spotify' ? 'Spotify' : 'YouTube'}`;

    root.innerHTML = `
      <div class="app" data-source="${name}">
        <nav class="side" aria-label="Playlists">
          <div class="brand"><strong>Trimit</strong><button class="switch" data-act="switch" title="Switch between Spotify and YouTube">${name === 'spotify' ? 'Spotify' : 'YouTube'} ${icon('swap')}</button></div>
          <div class="head">Your playlists ${btn('new-list', 'plus', 'New playlist')}</div>
          <div class="lists"></div>
          ${name === 'youtube' ? '<div class="video"></div>' : `<button class="switch" data-act="logout" style="margin-top:8px">${icon('logout')} Disconnect Spotify</button>`}
        </nav>
        <main class="main"></main>
        <footer class="bar">
          <div class="now"></div>
          <div class="ctl">
            <div class="btns">${btn('shuffle', 'shuffle', 'Shuffle')}${btn('prev', 'prev', 'Previous')}<button class="pp" data-act="toggle" aria-label="Play">${icon('play')}</button>${btn('next', 'next', 'Next')}${btn('repeat', 'repeat', 'Repeat')}</div>
            <div class="prog num"><span class="t0">0:00</span><input type="range" class="seek" min="0" max="1000" value="0" aria-label="Position in this part"><span class="t1">0:00</span></div>
          </div>
          <div class="extra">
            <label class="fade" title="How long each part fades in and out">Fade <input type="range" class="fadein" min="0" max="8" step="0.5"> <span class="fadev num"></span></label>
            ${btn('mute', 'volume', 'Mute')}<label title="Volume"><input type="range" class="vol" min="0" max="100" aria-label="Volume"></label>
          </div>
        </footer>
        <dialog></dialog>
      </div>`;

    this.source = name === 'spotify' ? new SpotifySource() : new YouTubeSource($('.video'));
    this.engine = new Engine(this.source, this.store.settings);
    const on = (type, fn) => this.engine.addEventListener(type, fn);
    on('change', () => this.paint());
    on('tick', () => { if (this.engine.playing && Date.now() - (this.savedAt ?? 0) > 2000) { this.savedAt = Date.now(); this.saveUi(true); } });
    on('started', () => { this.failures = 0; });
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
    document.addEventListener('keydown', (e) => this.key(e), { signal });

    $('.vol').value = this.store.settings.volume * 100;
    $('.fadein').value = this.store.settings.fade;
    this.source.connect().catch((e) => this === app && toast(e.message));
    this.restore();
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
      view: { ...view, clipId: clip?.id }, q: this.q,
      now: live?.item ? { list: this.queue.playlistId, clip: live.item.id, pos: live.pos } : null,
    });
  }

  restore() {
    const { view, now, q } = this.store.loadUi();
    this.q = q ?? '';
    const p = now && this.store.playlist(now.list), item = p?.clips.find((c) => c.id === now.clip);
    if (item) {
      this.queue.start(p.id, p.clips.map((c) => c.id), item.id, this.store.settings.shuffle);
      this.engine.show(item, clamp(now.pos, item.start, item.end - 0.2));
    }
    if (!view || !this.store.playlist(view.id)) return;
    if (view.page !== 'trim') this.view = { page: view.page, id: view.id };
    else if (view.song && this.store.playlist(view.listId)) {
      this.view = { ...view, clip: this.store.playlist(view.listId).clips.find((c) => c.id === view.clipId) ?? null };
    }
  }

  destroy() {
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
    ({ playlist: () => this.renderPlaylist(), add: () => this.renderAdd(), trim: () => this.renderTrim() })[this.view.page]();
    this.paint();
  }

  go(view) {
    this.view = view;
    this.render();
    $('.main').scrollTop = 0;
  }

  renderLists() {
    $('.lists').innerHTML = this.store.playlists.map((p) => `
      <button class="list${p.id === this.view.id ? ' sel' : ''}" data-act="open-list" data-id="${p.id}">${cover(p.clips[0]?.song.cover)}
        <span class="cut"><span class="name cut">${esc(p.name)}</span><span class="sub dim">${count(p)}</span></span></button>`).join('');
  }

  renderPlaylist() {
    const p = this.list;
    const total = p.clips.reduce((n, c) => n + c.end - c.start, 0);
    $('.main').innerHTML = `
      <header class="hero">${cover(p.clips[0]?.song.cover)}<div>Playlist<h1>${esc(p.name)}</h1><p>${count(p)}${total ? `, ${fmt(total)}` : ''}</p></div></header>
      <div class="body">
        <div class="tools">
          <button class="playbig" data-act="play-list" aria-label="Play playlist" ${p.clips.length ? '' : 'disabled'}>${icon('play')}</button>
          ${btn('shuffle', 'shuffle', 'Shuffle')}${btn('rename', 'edit', 'Rename playlist')}${btn('del-list', 'trash', 'Delete playlist')}
          <button class="btn" data-act="add">${icon('plus')} Add a part</button>
        </div>
        ${p.clips.length ? `
          <div class="cols"><span>#</span><span>Title</span><span>Part</span><span title="Length" style="display:grid;justify-items:end">${icon('clock')}</span><span></span></div>
          <ol class="clips">${p.clips.map((c, i) => this.rowHtml(c, i)).join('')}</ol>`
      : `<div class="empty"><h2>No parts yet</h2><p class="dim">Pick a song, mark the bit you love, and it lands here.</p><button class="btn accent" data-act="add">Add your first part</button></div>`}
      </div>`;
    tintFrom(p.clips[0]?.song.cover).then((c) => root.querySelector('.main')?.style.setProperty('--tint', c));
  }

  rowHtml(c, i) {
    const t = esc(c.song.title);
    return `<li class="row-clip" draggable="true" data-id="${c.id}">
      <span class="idx num" title="Drag to reorder"><span class="n">${i + 1}</span><span class="eq"><i></i><i></i><i></i></span>${icon('grip')}</span>
      <button class="song" data-act="play-clip" aria-label="Play ${t}">${cover(c.song.cover)}<span class="cut"><b class="cut">${t}</b><span class="cut">${esc(c.song.artist)}</span></span></button>
      <span class="when num">${fmt(c.start)} – ${fmt(c.end)}</span>
      <span class="len num">${fmt(c.end - c.start)}</span>
      <span class="acts">
        <a class="icon" href="${esc(c.song.url)}" target="_blank" rel="noopener" aria-label="${this.text.open}" title="${this.text.open}">${icon('open')}</a>
        ${btn('edit', 'edit', `Edit this part of ${c.song.title}`)}${btn('dup', 'copy', 'Add another part of this song')}${btn('del', 'trash', `Remove ${c.song.title}`)}
      </span></li>`;
  }

  renderAdd() {
    $('.main').innerHTML = `
      <div class="page"><div class="top">${btn('back', 'back', 'Back')}<h1>Add a part</h1></div>
        <form class="find" data-form="find" role="search">${icon(this.text.icon)}<label class="vh" for="q">${this.text.find}</label>
          <input class="field" id="q" placeholder="${this.text.find}" autocomplete="off" spellcheck="false" value="${esc(this.q)}"><span class="spin"></span></form>
        <p class="note" role="status">${this.text.hint}</p><ul class="found"></ul></div>`;
    $('#q').focus();
    $('#q').select();
    if (this.q && this.name === 'spotify' && !parseSpotify(this.q)) this.find(this.q);
  }

  renderTrim() {
    const { song, clip, listId } = this.view;
    const time = (h, label) => `
      <div class="time"><label for="t-${h}">${label}</label><div>
        <button type="button" class="icon" data-act="nudge" data-h="${h}" data-d="-0.5" aria-label="${label} half a second earlier" title="0.5s earlier">${icon('minus')}</button>
        <input class="num" id="t-${h}" name="${h}" inputmode="decimal" autocomplete="off">
        <button type="button" class="icon" data-act="nudge" data-h="${h}" data-d="0.5" aria-label="${label} half a second later" title="0.5s later">${icon('plus')}</button></div></div>`;
    $('.main').innerHTML = `
      <div class="page"><div class="top">${btn('back', 'back', 'Back')}<h1>${clip ? 'Edit part' : 'Pick your part'}</h1></div>
        <div class="trimhead">${cover(song.cover)}<div><h2>${esc(song.title)}</h2><p class="dim">${esc(song.artist)}</p></div></div>
        <form class="editor" data-form="save">
          <div class="ruler num"></div>
          <div class="track"><div class="part"></div>
            <div class="handle s" role="slider" tabindex="0" aria-label="Start" data-h="start" aria-valuemin="0"></div>
            <div class="handle e" role="slider" tabindex="0" aria-label="End" data-h="end" aria-valuemin="0"></div>
            <div class="head"><span class="knob num"></span></div></div>
          <div class="transport">
            <button type="button" class="btn soft" data-act="t-start" title="Start the part at the playhead (I)">${icon('markin')} Start here</button>
            <div class="mid">
              <button type="button" class="icon" data-act="jump" data-d="-5" aria-label="Back 5 seconds" title="Back 5s (←)">${icon('back5')}</button>
              <button type="button" class="playbig" data-act="t-play" aria-label="Play song" title="Play song (Space)">${icon('play')}</button>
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
    const big = $('[data-act=play-list]');
    if (big) {
      const on = playing && livePlaylist === this.view.id;
      setHtml(big, icon(on ? 'pause' : 'play'));
      big.ariaLabel = on ? 'Pause' : 'Play playlist';
    }
    $('.video')?.classList.toggle('open', !!item);
    const tp = $('[data-act=t-play]');
    if (tp) {
      const raw = playing && item.raw, preview = playing && !item.raw;
      setHtml(tp, icon(raw ? 'pause' : 'play'));
      tp.ariaLabel = raw ? 'Pause song' : 'Play song';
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

  playId(id) {
    const clip = this.store.playlist(this.queue.playlistId)?.clips.find((c) => c.id === id);
    if (clip) this.engine.play(clip);
  }

  step(auto = false) {
    const id = this.queue.next({ ...this.store.settings, auto });
    if (id) this.playId(id); else this.engine.finish();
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
    }
    song.duration = duration;
    this.store.save();
    const v = this.view;
    if (v.page === 'trim' && v.song.id === song.id) {
      v.song.duration = duration;
      if (this.engine.item?.raw) this.engine.item.end = duration;
      v.end = Math.min(v.end, duration);
      if (v.start >= v.end - 1) v.start = Math.max(0, v.end - 30);
      this.paintTrim();
    }
  }

  playRaw(at) {
    const { song } = this.view;
    this.engine.play({ id: 'raw', raw: true, song, start: 0, end: song.duration || 86400 }, { at, mode: 'preview' });
  }

  openTrim(song, { clip = null, at = 0, listId = this.view.id } = {}) {
    this.resumeItem = this.engine.mode === 'queue' && this.engine.item ? { item: this.engine.item, pos: this.engine.pos } : this.resumeItem;
    this.engine.pause();
    const start = clip?.start ?? at;
    const end = clip?.end ?? (song.duration ? Math.min(start + 30, song.duration) : start + 30);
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
    this.paintTrim();
    if (seek && which === 'start' && this.engine.mode === 'preview' && this.engine.item?.raw) this.engine.seek(v.start);
  }

  jump(d) {
    const { engine } = this;
    if (engine.mode === 'preview' && engine.item?.raw) engine.seek(engine.pos + d);
    else this.playRaw(clamp(this.view.start + d, 0, this.trimLength - 1));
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
    this.go({ page: 'playlist', id: this.store.playlists[Math.max(0, i - 1)].id });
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
    const id = el.closest('.row-clip')?.dataset.id;
    const clip = id && this.list.clips.find((c) => c.id === id);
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
      'open-list': () => { this.closeTrim(); this.go({ page: 'playlist', id: el.dataset.id }); },
      'new-list': () => this.askName('New playlist', `Playlist ${store.playlists.length + 1}`, (n) => { this.closeTrim(); this.go({ page: 'playlist', id: store.addPlaylist(n).id }); }),
      rename: () => this.askName('Rename playlist', this.list.name, (n) => { this.list.name = n; store.save(); this.render(); }),
      'del-list': () => this.removeList(),
      'play-list': () => (engine.item && engine.mode === 'queue' && this.queue.playlistId === view.id ? engine.toggle()
        : this.playClip(view.id, store.settings.shuffle ? this.list.clips[Math.floor(Math.random() * this.list.clips.length)].id : undefined)),
      'play-clip': () => (id === this.liveId ? engine.toggle() : this.playClip(view.id, id)),
      add: () => this.go({ page: 'add', id: view.id }),
      back: () => { this.closeTrim(); this.go({ page: 'playlist', id: view.id }); },
      edit: () => this.openTrim(clip.song, { clip }),
      dup: () => this.openTrim(clip.song, { at: Math.min(clip.end, Math.max(0, (clip.song.duration || Infinity) - 5)) }),
      del: () => this.removeClip(id),
      pick: () => { const s = this.found.songs[el.dataset.i]; this.openTrim(s, { at: this.found.at }); },
      nudge: () => this.setTrim(el.dataset.h, view[el.dataset.h] + Number(el.dataset.d), { seek: true }),
      jump: () => this.jump(Number(el.dataset.d)),
      mute: () => {
        const s = store.settings;
        if (s.volume) { this.unmuted = s.volume; s.volume = 0; } else s.volume = this.unmuted ?? 0.8;
        store.save(); this.paint();
      },
      't-play': () => (engine.mode === 'preview' && engine.item?.raw ? engine.toggle() : this.playRaw(view.start)),
      't-start': () => { if (this.markable()) this.setTrim('start', engine.now(), { push: true }); },
      't-end': () => { if (this.markable()) this.setTrim('end', engine.now(), { push: true }); },
      't-preview': () => {
        if (engine.playing && !engine.item.raw) return engine.pause();
        engine.play({ id: 'preview', song: view.song, start: view.start, end: view.end }, { mode: 'preview' });
      },
    };
    acts[el.dataset.act]?.();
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
      say(found.songs.length ? this.text.hint : 'Nothing found. Try the artist and song name.');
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
    const err = $('.err');
    err.textContent = '';
    const v = this.view, f = e.target;
    const start = parseTime(f.start.value), end = parseTime(f.end.value);
    if (start === null || end === null) return void (err.textContent = 'Type times like 1:05 or 65.');
    if (end - start < 1) return void (err.textContent = 'The end has to be at least a second after the start.');
    if (v.song.duration && end > v.song.duration + 1) return void (err.textContent = `This song is only ${fmt(v.song.duration)} long.`);
    const listId = v.clip ? v.listId : f.list.value;
    this.store.putClip(listId, { id: v.clip?.id ?? uid(), song: v.song, start, end });
    this.syncQueue(listId);
    if (e.submitter?.name === 'more') {
      this.renderLists();
      toast(`Saved ${fmt(start)} – ${fmt(end)}`);
      const at = Math.min(end, Math.max(0, (v.song.duration || Infinity) - 5));
      Object.assign(v, { song: { ...v.song }, listId, start: at, end: Math.min(at + 30, v.song.duration || Infinity) });
      document.activeElement?.blur();
      this.paintTrim();
      return;
    }
    if (v.clip && this.engine.mode === 'queue' && this.engine.item?.id === v.clip.id) {
      this.engine.show(this.store.playlist(listId).clips.find((c) => c.id === v.clip.id));
    }
    this.closeTrim();
    this.go({ page: 'playlist', id: listId });
  }

  input(e) {
    const el = e.target, s = this.store.settings;
    if (el.matches('.vol')) { s.volume = el.value / 100; fill(el); }
    else if (el.matches('.fadein')) { s.fade = Number(el.value); this.paint(); }
    else if (el.matches('.seek')) {
      this.seeking = true;
      const { item } = this.engine;
      if (item) setText($('.t0'), fmt((el.value / 1000) * (Math.min(item.end, item.song.duration || item.end) - item.start)));
      fill(el);
    } else if (el.id === 'q') {
      this.q = el.value;
      this.saveUi();
      clearTimeout(this.findTimer);
      this.findTimer = setTimeout(() => this.find(this.q, true), this.name === 'youtube' ? 0 : 300);
    }
  }

  changed(e) {
    const el = e.target;
    if (el.matches('.vol, .fadein')) this.store.save();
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
    if (e.target.closest('input:not([type=range]), select, dialog') || e.metaKey || e.ctrlKey) return;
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
    const row = e.target.closest?.('.row-clip');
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
      this.scrub = at(ev);
      this.paintHead(this.scrub);
    };
    const stop = new AbortController();
    const up = () => {
      stop.abort();
      this.held = false;
      handle?.classList.remove('held');
      if (this.view.page !== 'trim') return;
      if (which) return this.setTrim(which, this.view[which], { seek: true });
      const t = this.scrub;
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

const count = (p) => `${p.clips.length} ${p.clips.length === 1 ? 'part' : 'parts'}`;
// Touch the page only when something changed: no flicker, no lost clicks.
function setText(el, text) { if (el.textContent !== text) el.textContent = text; }
const drawn = new WeakMap();
function setHtml(el, html) { if (drawn.get(el) !== html) { el.innerHTML = html; drawn.set(el, html); } }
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
