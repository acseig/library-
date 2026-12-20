'use strict';
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const IA = 'https://archive.org';
const key = (id, i) => `${id}/${String(i).padStart(4, '0')}`;
const natural = (a, b) => a.localeCompare(b, undefined, {numeric: true, sensitivity: 'base'});
const ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>'
};

/* ---------------- storage (IndexedDB) ---------------- */
const DB = (() => {
  let p;
  const open = () => p ??= new Promise((res, rej) => {
    const r = indexedDB.open('shelf', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('books', {keyPath: 'id'});
      r.result.createObjectStore('files');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const tx = async (store, mode, fn) => {
    const d = await open();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => res(req?.result);
      t.onerror = t.onabort = () => rej(t.error);
    });
  };
  return {
    books: () => tx('books', 'readonly', s => s.getAll()),
    book: id => tx('books', 'readonly', s => s.get(id)),
    put: b => tx('books', 'readwrite', s => s.put(b)),
    file: k => tx('files', 'readonly', s => s.get(k)),
    putFile: (k, blob) => tx('files', 'readwrite', s => s.put(blob, k)),
    hasFile: k => tx('files', 'readonly', s => s.count(k)),
    delFile: k => tx('files', 'readwrite', s => s.delete(k)),
    remove: async id => {
      await tx('files', 'readwrite', s => s.delete(IDBKeyRange.bound(id + '/', id + '/\uffff')));
      await tx('books', 'readwrite', s => s.delete(id));
    }
  };
})();

/* ---------------- helpers ---------------- */
function fmt(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
function fmtLong(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.round(sec % 3600 / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}
function fmtBytes(n) {
  if (!n) return '0 MB';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n < 10 && i > 1 ? 1 : 0)} ${u[i]}`;
}
function parseLen(v) {
  if (v == null || v === '') return 0;
  if (/^\d+(\.\d+)?$/.test(v)) return +v;
  return String(v).split(':').reduce((a, x) => a * 60 + (+x || 0), 0);
}
function toast(msg, ms = 3200) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.h); toast.h = setTimeout(() => t.hidden = true, ms);
}
function ask(title, body, buttons) {
  return new Promise(res => {
    const d = $('dlg');
    $('dlg-t').textContent = title;
    $('dlg-body').innerHTML = body;
    $('dlg-btns').innerHTML = buttons.map((b, i) => `<button class="btn ${b.cls || ''}" data-i="${i}">${esc(b.label)}</button>`).join('');
    d.hidden = false;
    const done = v => { d.hidden = true; d.onclick = null; document.removeEventListener('keydown', onKey); res(v); };
    const onKey = e => { if (e.key === 'Escape') done(null); };
    document.addEventListener('keydown', onKey);
    d.onclick = e => {
      if (e.target === d) return done(null);
      const b = e.target.closest('[data-i]'); if (b) return done(buttons[b.dataset.i].val);
      const o = e.target.closest('[data-val]'); if (o) done(o.dataset.val);
    };
    d.querySelector('button')?.focus();
  });
}
const totalDur = b => b.tracks.reduce((a, t) => a + (t.dur || 0), 0);
const posSec = b => b.tracks.slice(0, b.pos?.t || 0).reduce((a, t) => a + (t.dur || 0), 0) + (b.pos?.s || 0);
function progress(b) {
  if (b.done) return 1;
  const tot = totalDur(b);
  if (tot && b.tracks.every(t => t.dur)) return Math.min(1, posSec(b) / tot);
  return b.tracks.length ? ((b.pos?.t || 0) + ((b.pos?.s || 0) > 0 ? .5 : 0)) / b.tracks.length : 0;
}

/* covers: stored image, or a typeset cloth cover */
const coverUrls = new Map();
function coverURL(b) {
  if (b.cover) {
    let u = coverUrls.get(b.id);
    if (!u) { u = URL.createObjectURL(b.cover); coverUrls.set(b.id, u); }
    return u;
  }
  let h = 0; for (const c of b.id + b.title) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const cloths = ['#6e1b28', '#1d3c5a', '#2e4a2f', '#4a2d5c', '#7a4a12', '#22303a', '#5b2a1d'];
  const bg = cloths[h % cloths.length];
  const words = String(b.title || 'Untitled').split(/\s+/); const lines = []; let line = '';
  for (const w of words) { if ((line + ' ' + w).trim().length > 14 && line) { lines.push(line); line = w; } else line = (line + ' ' + w).trim(); }
  if (line) lines.push(line);
  const L = lines.slice(0, 5);
  const y0 = 230 - L.length * 25;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="${bg}"/><rect x="22" y="22" width="356" height="356" fill="none" stroke="#f0a202" stroke-width="2"/><rect x="32" y="32" width="336" height="336" fill="none" stroke="#f0a20266" stroke-width="1"/>${L.map((l, i) => `<text x="200" y="${y0 + i * 50}" text-anchor="middle" font-family="Georgia,serif" font-weight="700" font-size="38" fill="#fff6ef">${esc(l)}</text>`).join('')}<text x="200" y="345" text-anchor="middle" font-family="Georgia,serif" font-size="20" fill="#f0a202">${esc(String(b.author || '').slice(0, 30))}</text></svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

/* ---------------- Internet Archive / LibriVox ---------------- */
async function iaSearch(q) {
  const words = q.replace(/[^\p{L}\p{N}\s'-]/gu, ' ').split(/\s+/).filter(Boolean);
  const terms = words.join(' AND ');
  const query = 'collection:librivoxaudio AND mediatype:audio' + (terms ? ` AND (title:(${terms}) OR creator:(${terms}))` : '');
  const u = new URL(IA + '/advancedsearch.php');
  u.searchParams.set('q', query);
  for (const f of ['identifier', 'title', 'creator', 'downloads']) u.searchParams.append('fl[]', f);
  u.searchParams.append('sort[]', 'downloads desc');
  u.searchParams.set('rows', '40');
  u.searchParams.set('output', 'json');
  const r = await fetch(u);
  if (!r.ok) throw new Error('Search failed (' + r.status + ')');
  return (await r.json()).response.docs;
}
async function iaItem(id) {
  const r = await fetch(`${IA}/metadata/${encodeURIComponent(id)}`);
  if (!r.ok) throw new Error('Could not load book (' + r.status + ')');
  const j = await r.json();
  if (!j.files) throw new Error('That item was not found');
  const files = j.files;
  const pick = fmts => files.filter(f => fmts.includes(f.format));
  let list = pick(['64Kbps MP3']);
  if (!list.length) list = pick(['VBR MP3', '128Kbps MP3', 'MP3']);
  if (!list.length) list = files.filter(f => /\.(mp3|m4a|m4b|ogg|opus|aac|flac)$/i.test(f.name) && f.source === 'original');
  const docFile = list.length ? null : pickDoc(files);
  if (!list.length && !docFile) throw new Error('No audio or ebook files in that item');
  const trackNo = f => parseInt(String(f.track || '').split('/')[0], 10);
  list.sort((a, b) => (trackNo(a) || 0) - (trackNo(b) || 0) || natural(a.name, b.name));
  const m = j.metadata || {};
  const one = v => Array.isArray(v) ? v.join(', ') : (v || '');
  return {
    id: 'ia:' + id, ia: id, source: 'archive',
    title: one(m.title) || id,
    author: one(m.creator),
    desc: one(m.description).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1200),
    tracks: list.map(f => ({
      title: f.title || f.name.replace(/\.[^.]+$/, '').replace(/_/g, ' '),
      dur: parseLen(f.length),
      size: +f.size || 0,
      url: `${IA}/download/${encodeURIComponent(id)}/${f.name.split('/').map(encodeURIComponent).join('/')}`
    })),
    doc: docFile ? docFromIA(id, docFile) : undefined,
    pos: {t: 0, s: 0}, got: 0, marks: [], speed: 1, added: Date.now(), played: 0
  };
}
// ebooks: EPUB first, then PDF, then plain text; originals before converted copies; skip huge files
const docFormat = name => (String(name).match(/\.(epub|pdf|txt)$/i) || [])[1]?.toLowerCase() || null;
function pickDoc(files) {
  const docs = files.filter(f => docFormat(f.name));
  const score = f => (f.source === 'original' ? 0 : 10) + ({epub: 0, pdf: 1, txt: 2}[docFormat(f.name)]) +
    (/_djvu\.txt$/i.test(f.name) ? 5 : 0) + ((+f.size || 0) > 60e6 ? 30 : 0);
  return docs.sort((a, b) => score(a) - score(b))[0] || null;
}
const docFromIA = (id, f) => ({format: docFormat(f.name), name: f.name, size: +f.size || 0,
  url: `${IA}/download/${encodeURIComponent(id)}/${f.name.split('/').map(encodeURIComponent).join('/')}`, saved: false, pos: null, pct: 0});
async function fetchBlob(url, signal, onp) {
  const r = await fetch(url, {signal});
  if (!r.ok) throw Object.assign(new Error('Download failed (' + r.status + ')'), {status: r.status});
  const total = +r.headers.get('content-length') || 0;
  if (!r.body || !total) return r.blob();
  const reader = r.body.getReader(); const chunks = []; let got = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    chunks.push(value); got += value.length; onp(got / total);
  }
  return new Blob(chunks, {type: r.headers.get('content-type') || 'audio/mpeg'});
}
async function fetchCover(url) {
  try { const r = await fetch(url); if (r.ok) { const b = await r.blob(); if (b.type.startsWith('image/')) return b; } } catch {}
  return null;
}

/* ---------------- downloads ---------------- */
const jobs = new Map();
const units = b => b.tracks.length + (b.doc?.url ? 1 : 0);
const savedUnits = b => (b.got || 0) + (b.doc?.url && b.doc.saved ? 1 : 0);
const needsDownload = b => ((b.got || 0) < b.tracks.length && !!b.tracks[0]?.url) || (!!b.doc?.url && !b.doc.saved);
function jobPct(b) {
  const j = jobs.get(b.id); if (!j) return null;
  return Math.round((savedUnits(b) + j.frac) / Math.max(1, units(b)) * 100);
}
function paintJobs() {
  for (const el of document.querySelectorAll('[data-job]')) {
    const b = library.find(x => x.id === el.dataset.job); if (!b) continue;
    const p = jobPct(b);
    if (el.tagName === 'I') el.style.width = (p ?? Math.round(savedUnits(b) / Math.max(1, units(b)) * 100)) + '%';
    else if (p != null) el.textContent = `Saving ${p}%`;
  }
}
let paintQueued = false;
const queuePaint = () => { if (!paintQueued) { paintQueued = true; requestAnimationFrame(() => { paintQueued = false; paintJobs(); }); } };

async function fetchRetry(url, job) {
  for (let tries = 1; ; tries++) {
    job.frac = 0;
    try { return await fetchBlob(url, job.ctrl.signal, f => { job.frac = f; queuePaint(); }); }
    catch (e) {
      // give up at once on a pause or a missing file; otherwise retry a few times
      if (e.name === 'AbortError' || (e.status >= 400 && e.status < 500) || tries >= 4) throw e;
      await new Promise(r => setTimeout(r, 1500 * tries));
      if (job.ctrl.signal.aborted) throw new DOMException('Paused', 'AbortError');
    }
  }
}
const docKey = id => id + '/doc';
async function download(b) {
  if (jobs.has(b.id)) return;
  const job = {ctrl: new AbortController(), frac: 0};
  jobs.set(b.id, job);
  if (b.resume === false) { b.resume = true; DB.put(b).catch(() => {}); }
  navigator.storage?.persist?.().catch(() => {});
  renderAll();
  try {
    let got = 0;
    for (let i = 0; i < b.tracks.length; i++) {
      if (await DB.hasFile(key(b.id, i))) { got++; continue; }
      const blob = await fetchRetry(b.tracks[i].url, job);
      await DB.putFile(key(b.id, i), blob);
      b.got = ++got; job.frac = 0;
      await DB.put(b); queuePaint();
    }
    b.got = got;
    if (b.doc?.url && !b.doc.saved) {
      if (!(await DB.hasFile(docKey(b.id)))) {
        const blob = await fetchRetry(b.doc.url, job);
        await DB.putFile(docKey(b.id), blob);
        b.doc.size = blob.size;
      }
      b.doc.saved = true; job.frac = 0;
    }
    await DB.put(b);
    toast(`“${b.title}” is ready to ${b.tracks.length ? 'play' : 'read'} offline`);
  } catch (e) {
    if (e.name === 'AbortError') { if (b.resume === false) toast('Download paused — resume it from the book’s menu'); }
    else if (e.name === 'QuotaExceededError' || /quota/i.test(e.message)) toast('Your device is out of space for downloads. Free up space, then tap the book’s ⋯ menu → Download the rest.', 7000);
    else if (!document.hidden) toast(navigator.onLine ? `Download interrupted (${e.message}). It will continue automatically.` : 'You went offline. The download will continue when you’re back online.', 5000);
  } finally {
    jobs.delete(b.id); renderAll();
  }
}
// restart any unfinished downloads (on launch, when back online, when the app comes back to the screen)
function resumeDownloads() {
  if (!navigator.onLine) return;
  for (const b of library) if (needsDownload(b) && b.resume !== false) download(b);
}

/* ---------------- library ---------------- */
let library = [];
async function loadLibrary() { library = await DB.books(); }
function renderLibrary() {
  const q = $('lib-q').value.trim().toLowerCase();
  const sort = $('lib-sort').value;
  let list = library.filter(b => !q || (b.title + ' ' + b.author).toLowerCase().includes(q));
  const by = {
    recent: (a, b) => (b.played || b.added) - (a.played || a.added),
    added: (a, b) => b.added - a.added,
    title: (a, b) => natural(a.title, b.title),
    author: (a, b) => natural(a.author || '~', b.author || '~') || natural(a.title, b.title)
  };
  list.sort(by[sort]);
  $('lib-empty').hidden = library.length > 0;
  $('lib-grid').innerHTML = list.map(b => {
    const p = jobPct(b), ebook = !b.tracks.length;
    const badge = p != null ? `<span class="badge" data-job="${esc(b.id)}">Saving ${p}%</span>`
      : needsDownload(b) ? `<span class="badge">${savedUnits(b)}/${units(b)} saved</span>`
      : b.done ? '<span class="badge">Finished</span>' : '';
    const kind = ebook ? '<span class="kind">Ebook</span>' : b.doc ? '<span class="kind">Audio + ebook</span>' : '';
    const pct = ebook ? (b.doc?.pct || 0) : progress(b);
    const pr = p != null ? `<i data-job="${esc(b.id)}" style="width:${p}%;background:#fff"></i>` : `<i style="width:${Math.round(pct * 100)}%"></i>`;
    return `<div class="book">
      <button class="open" data-play="${esc(b.id)}" aria-label="${ebook ? 'Read' : 'Play'} ${esc(b.title)}">
        <span class="cv"><img src="${coverURL(b)}" alt="" loading="lazy">${badge}${kind}<span class="pb">${pr}</span></span>
        <b>${esc(b.title)}</b><small>${esc(b.author || 'Unknown author')}</small>
      </button>
      <button class="more" data-more="${esc(b.id)}" aria-label="Options for ${esc(b.title)}">⋯</button>
    </div>`;
  }).join('');

  const c = [...library].filter(b => b.played && !b.done).sort((a, b) => b.played - a.played)[0];
  const hero = $('continue');
  hero.hidden = !c;
  if (c) {
    const tot = totalDur(c), left = tot - posSec(c);
    hero.innerHTML = `<img src="${coverURL(c)}" alt="">
      <div><span class="small" style="color:inherit;opacity:.8">Continue listening</span>
      <h2>${esc(c.title)}</h2><p>${esc(c.author || '')}</p>
      <p>${esc(c.tracks[c.pos.t]?.title || '')}${tot ? ' · ' + fmtLong(left) + ' left' : ''}</p>
      <div class="prog"><i style="width:${Math.round(progress(c) * 100)}%"></i></div>
      <button class="btn" data-play="${esc(c.id)}">${cur?.id === c.id && !A.paused ? 'Open player' : 'Resume'}</button></div>`;
  }
  renderStorage();
}
async function renderStorage() {
  if (!navigator.storage?.estimate) return;
  const {usage, quota} = await navigator.storage.estimate();
  const persisted = await navigator.storage.persisted?.();
  $('storage').textContent = `Using ${fmtBytes(usage)} of about ${fmtBytes(quota)} available on this device.` +
    (persisted ? ' Storage is marked persistent, so the browser won’t clear it on its own.' : ' Tip: install Shelf to your home screen so the browser keeps your downloads.');
}
async function bookMenu(b) {
  const p = jobs.has(b.id), n = b.tracks.length;
  const parts = [esc(b.author || 'Unknown author')];
  if (n) parts.push(`${n} chapter${n === 1 ? '' : 's'}${totalDur(b) ? ' · ' + fmtLong(totalDur(b)) : ''}`, `${b.got || 0} saved offline`);
  if (b.doc) parts.push(`${b.doc.format.toUpperCase()} ebook${b.doc.size ? ' · ' + fmtBytes(b.doc.size) : ''}${b.doc.url && !b.doc.saved ? ' (not downloaded yet)' : ''}`);
  const info = `<p class="small" style="margin:0">${parts.join(' · ')}</p>${b.desc ? `<p class="small" style="max-height:140px;overflow:auto">${esc(b.desc)}</p>` : ''}`;
  const btns = [];
  if (n) btns.push({label: 'Play', cls: 'primary', val: 'play'});
  if (b.doc) btns.push({label: 'Read', cls: n ? '' : 'primary', val: 'read'});
  if (p) btns.push({label: 'Pause download', val: 'pause'});
  else if (needsDownload(b)) btns.push({label: 'Download the rest', val: 'resume'});
  if (n) btns.push({label: b.doc ? 'Replace ebook' : 'Attach ebook', val: 'attach'});
  if (n && b.doc) btns.push({label: 'Remove ebook', val: 'rmdoc'});
  if (n) btns.push({label: b.done ? 'Mark as unfinished' : 'Mark as finished', val: 'done'});
  btns.push({label: 'Delete', cls: 'danger', val: 'delete'});
  const v = await ask(b.title, info, btns);
  if (v === 'play') play(b, true);
  if (v === 'read') openReader(b);
  if (v === 'attach') attachDoc(b);
  if (v === 'rmdoc') {
    if (!(await ask('Remove the ebook?', `<p>The ebook attached to “${esc(b.title)}” will be deleted from this device. The audiobook stays.</p>`, [{label: 'Cancel', val: false}, {label: 'Remove', cls: 'primary', val: true}]))) return;
    await DB.delFile(docKey(b.id)); delete b.doc; await DB.put(b); renderAll(); toast('Ebook removed');
  }
  if (v === 'pause') { b.resume = false; jobs.get(b.id)?.ctrl.abort(); await DB.put(b); }
  if (v === 'resume') download(b);
  if (v === 'done') { b.done = !b.done; if (!b.done) b.pos = {t: 0, s: 0}; await DB.put(b); renderAll(); }
  if (v === 'delete') {
    const ok = await ask('Delete this book?', `<p>“${esc(b.title)}” and its downloaded audio will be removed from this device.</p>`, [{label: 'Cancel', val: false}, {label: 'Delete', cls: 'primary', val: true}]);
    if (!ok) return;
    jobs.get(b.id)?.ctrl.abort();
    if (cur?.id === b.id) { A.pause(); A.removeAttribute('src'); cur = null; $('mini').hidden = true; closePlayer(); }
    await DB.remove(b.id);
    URL.revokeObjectURL(coverUrls.get(b.id) || ''); coverUrls.delete(b.id);
    library = library.filter(x => x.id !== b.id); renderAll(); toast('Deleted');
  }
}

/* ---------------- ebooks ---------------- */
const isDoc = f => !!docFormat(f.name) || /^(application\/(pdf|epub\+zip)|text\/plain)$/.test(f.type);
const fileFormat = f => docFormat(f.name) || {'application/pdf': 'pdf', 'application/epub+zip': 'epub', 'text/plain': 'txt'}[f.type];
async function storeDoc(b, f) {
  await DB.putFile(docKey(b.id), f.slice(0, f.size, f.type));
  b.doc = {format: fileFormat(f), name: f.name, size: f.size, saved: true, pos: null, pct: 0};
}
async function docFromLink(raw) {
  let u; try { u = new URL(raw.includes('://') ? raw : IA + '/details/' + raw); } catch { throw new Error('That isn’t a valid link'); }
  const m = u.hostname.endsWith('archive.org') && u.pathname.match(/^\/(?:details|download|metadata)\/([^/]+)\/?$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    const r = await fetch(`${IA}/metadata/${encodeURIComponent(id)}`);
    const j = r.ok ? await r.json() : {};
    const f = j.files && pickDoc(j.files);
    if (!f) throw new Error('No EPUB, PDF or TXT file in that item');
    return docFromIA(id, f);
  }
  const format = docFormat(u.pathname);
  if (!format) throw new Error('Link to an .epub, .pdf or .txt file, or an archive.org item');
  return {format, name: decodeURIComponent(u.pathname.split('/').pop()), size: 0, url: u.href, saved: false, pos: null, pct: 0};
}
async function attachDoc(b) {
  const v = await ask('Attach an ebook', `<p class="small" style="margin:0">Read along while you listen. Choose an EPUB, PDF or TXT file, or paste a link.</p>
    <label class="field">File<input id="att-file" type="file" accept=".epub,.pdf,.txt,application/pdf,application/epub+zip,text/plain"></label>
    <label class="field">or link<input id="att-url" type="text" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="https://archive.org/details/…"></label>`,
    [{label: 'Cancel', val: null}, {label: 'Attach', cls: 'primary', val: 'ok'}]);
  if (v !== 'ok') return;
  const f = $('att-file').files[0], link = $('att-url').value.trim();
  try {
    if (f) {
      if (!isDoc(f)) throw new Error('Choose an EPUB, PDF or TXT file');
      await DB.delFile(docKey(b.id)); await storeDoc(b, f); await DB.put(b); toast('Ebook attached'); renderAll();
    } else if (link) {
      const doc = await docFromLink(link);
      await DB.delFile(docKey(b.id)); b.doc = doc; b.resume = true; await DB.put(b); renderAll(); download(b);
    } else toast('Choose a file or paste a link');
  } catch (e) { toast(e.message, 5000); }
}
function openReader(b) {
  if (!b.doc) return;
  if (!b.doc.saved) { toast(navigator.onLine ? 'The ebook is still downloading' : 'The ebook isn’t downloaded yet'); if (!jobs.has(b.id)) download(b); return; }
  window.Reader.open(b);
}

/* ---------------- discover ---------------- */
let lastResults = [];
async function search(q) {
  const box = $('results');
  if (!navigator.onLine) { box.innerHTML = '<p class="empty">You’re offline. Your downloaded books are in the Library.</p>'; return; }
  box.innerHTML = '<p class="empty">Searching…</p>';
  try {
    lastResults = await iaSearch(q);
    renderResults();
  } catch (e) {
    box.innerHTML = `<p class="empty">Couldn’t reach the Internet Archive: ${esc(e.message)}</p>`;
  }
}
function renderResults() {
  const box = $('results');
  if (!lastResults.length) { box.innerHTML = '<p class="empty">No books found. Try a shorter title or just the author’s surname.</p>'; return; }
  box.innerHTML = lastResults.map(d => {
    const id = 'ia:' + d.identifier, have = library.find(b => b.id === id);
    const creator = Array.isArray(d.creator) ? d.creator.join(', ') : d.creator;
    const p = have && jobPct(have);
    const action = have
      ? (p != null ? `<span class="small" data-job="${esc(id)}">Saving ${p}%</span><div class="meter"><i data-job="${esc(id)}" style="width:${p}%"></i></div>`
        : `<button class="btn" data-play="${esc(id)}">${have.got >= have.tracks.length ? 'Play' : 'In library'}</button>`)
      : `<button class="btn primary" data-get="${esc(d.identifier)}">Download</button>`;
    return `<div class="res"><img src="${IA}/services/img/${encodeURIComponent(d.identifier)}" alt="" loading="lazy">
      <div><b>${esc(d.title)}</b><small>${esc(creator || 'Unknown')} · ${Number(d.downloads || 0).toLocaleString()} downloads</small></div>
      <div class="dl">${action}</div></div>`;
  }).join('');
}
async function addFromArchive(identifier, btn) {
  if (btn) { btn.disabled = true; btn.textContent = 'Preparing…'; }
  try {
    const b = await iaItem(identifier);
    const existing = library.find(x => x.id === b.id);
    if (existing) { toast('Already in your library'); return existing; }
    b.cover = await fetchCover(`${IA}/services/img/${encodeURIComponent(identifier)}`);
    const size = b.tracks.reduce((a, t) => a + t.size, 0);
    await DB.put(b); library.push(b);
    toast(`Downloading ${b.tracks.length} chapter${b.tracks.length === 1 ? '' : 's'}${size ? ' (' + fmtBytes(size) + ')' : ''}…`);
    download(b);
    return b;
  } catch (e) {
    toast(e.message, 5000);
    if (btn) { btn.disabled = false; btn.textContent = 'Download'; }
  }
}

/* ---------------- import ---------------- */
let impFiles = [], impDocs = [];
const isAudio = f => f.type.startsWith('audio/') || /\.(mp3|m4a|m4b|aac|ogg|oga|opus|flac|wav)$/i.test(f.name);
function setImport(files) {
  impFiles = [...files].filter(f => isAudio(f) && !isDoc(f)).sort((a, b) => natural(a.name, b.name));
  impDocs = [...files].filter(isDoc).sort((a, b) => natural(a.name, b.name));
  $('imp-list').innerHTML = [...impFiles, ...impDocs].map(f => `<li>${esc(f.name)} <span>· ${fmtBytes(f.size)}${isDoc(f) ? ' · ebook' : ''}</span></li>`).join('');
  const first = impFiles[0] || impDocs[0];
  if (first && !$('imp-title').value) {
    const n = first.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ');
    $('imp-title').value = impFiles.length > 1 ? n.replace(/(\s*[-–—.]?\s*(part|chapter|ch|track|disc|cd)?\s*\d+\s*)+$/i, '').trim() || n : n;
  }
  if (impDocs.length > 1 && !impFiles.length) $('imp-list').insertAdjacentHTML('beforeend', '<li><b>Each ebook will be added as its own book.</b></li>');
  if ([...files].length && !first) toast('Those don’t look like audio or ebook files');
}
function probeDuration(blob) {
  return new Promise(res => {
    const a = new Audio(), u = URL.createObjectURL(blob);
    const end = d => { clearTimeout(t); URL.revokeObjectURL(u); a.removeAttribute('src'); res(isFinite(d) ? d : 0); };
    const t = setTimeout(() => end(0), 10000);
    a.preload = 'metadata';
    a.onloadedmetadata = () => end(a.duration);
    a.onerror = () => end(0);
    a.src = u;
  });
}
async function importBook(e) {
  e.preventDefault();
  if (!impFiles.length && !impDocs.length) { toast('Choose audio or ebook files'); return; }
  const btn = e.submitter || $('import-form').querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    const newId = () => 'loc:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const cf = $('imp-cover').files[0];
    const base = () => ({source: 'import', author: $('imp-author').value.trim(), cover: cf ? cf.slice(0, cf.size, cf.type) : null,
      tracks: [], got: 0, pos: {t: 0, s: 0}, marks: [], speed: 1, added: Date.now(), played: 0});
    if (!impFiles.length) { // ebooks only: one book per file
      const single = impDocs.length === 1;
      for (const f of impDocs) {
        btn.textContent = 'Saving…';
        const b = {...base(), id: newId(), title: (single && $('imp-title').value.trim()) || f.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ')};
        await storeDoc(b, f); await DB.put(b); library.push(b);
      }
      const count = impDocs.length;
      $('import-form').reset(); impFiles = []; impDocs = []; $('imp-list').innerHTML = '';
      toast(single ? 'Ebook added' : `${count} ebooks added`);
      go('library'); return;
    }
    const id = newId();
    const tracks = [];
    for (let i = 0; i < impFiles.length; i++) {
      btn.textContent = `Saving ${i + 1} of ${impFiles.length}…`;
      const f = impFiles[i];
      await DB.putFile(key(id, i), f.slice(0, f.size, f.type || 'audio/mpeg'));
      tracks.push({title: impFiles.length > 1 ? f.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ') : 'Full book', dur: await probeDuration(f)});
    }
    const b = {...base(), id, title: $('imp-title').value.trim() || 'Untitled', tracks, got: tracks.length};
    if (impDocs[0]) await storeDoc(b, impDocs[0]);
    await DB.put(b); library.push(b);
    $('import-form').reset(); impFiles = []; impDocs = []; $('imp-list').innerHTML = '';
    navigator.storage?.persist?.().catch(() => {});
    toast(`Added “${b.title}”`);
    go('library');
  } catch (err) {
    toast('Couldn’t save: ' + (err.message || err.name) + '. The device may be out of space.', 6000);
  } finally {
    btn.disabled = false; btn.textContent = 'Add to library';
  }
}
async function addFromUrl(e) {
  e.preventDefault();
  const raw = $('url-in').value.trim();
  if (/^[\w.\-]+$/.test(raw) && !raw.includes('..')) { const b = await addFromArchive(raw); if (b) { $('url-form').reset(); go('library'); } return; }
  let u; try { u = new URL(raw); } catch { toast('That isn’t a valid link'); return; }
  const m = u.hostname.endsWith('archive.org') && u.pathname.match(/^\/(?:details|download|metadata)\/([^/]+)/);
  if (m) { const b = await addFromArchive(decodeURIComponent(m[1])); if (b) { $('url-form').reset(); go('library'); } return; }
  const name = decodeURIComponent(u.pathname.split('/').pop() || 'Audiobook').replace(/\.[^.]+$/, '').replace(/[_+]/g, ' ');
  const fmtDoc = docFormat(u.pathname);
  const b = {id: 'url:' + Date.now().toString(36), source: 'url', title: name, author: u.hostname, cover: null,
    tracks: fmtDoc ? [] : [{title: 'Full book', dur: 0, url: u.href}], got: 0, pos: {t: 0, s: 0}, marks: [], speed: 1, added: Date.now(), played: 0};
  if (fmtDoc) b.doc = {format: fmtDoc, name: decodeURIComponent(u.pathname.split('/').pop()), size: 0, url: u.href, saved: false, pos: null, pct: 0};
  await DB.put(b); library.push(b);
  $('url-form').reset(); go('library');
  toast('Downloading… (some sites block downloads from other apps)');
  download(b);
}

/* ---------------- player ---------------- */
const A = $('audio');
let cur = null, curSrc = '', lastSave = 0, pausedAt = 0;
const SPEEDS = [0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
let sleep = {mode: null, at: 0};

let loadSeq = 0;
async function play(b, open) {
  if (!b.tracks.length) return openReader(b);
  if (cur?.id === b.id && A.src) { if (open) openPlayer(); if (A.paused) A.play().catch(() => {}); return; }
  if (b.done) { b.done = false; b.pos = {t: 0, s: 0}; }
  if (await loadTrack(b, b.pos?.t || 0, b.pos?.s || 0, true) && open) openPlayer();
}
async function loadTrack(b, t, s, autoplay, quiet) {
  const tr = b.tracks[t]; if (!tr) return false;
  const seq = ++loadSeq;
  const blob = await DB.file(key(b.id, t));
  if (seq !== loadSeq) return false; // a newer chapter was picked meanwhile
  let src;
  if (blob) src = URL.createObjectURL(blob);
  else if (tr.url && navigator.onLine) src = tr.url;
  else { if (!quiet) toast(tr.url ? 'This chapter isn’t downloaded yet and you’re offline' : 'This chapter is missing'); return false; }
  if (curSrc.startsWith('blob:')) URL.revokeObjectURL(curSrc);
  if (cur && cur.id !== b.id) await save(true);
  cur = b; curSrc = src;
  b.pos = {t, s}; b.played = Date.now();
  A.src = src;
  A.defaultPlaybackRate = A.playbackRate = b.speed || 1;
  A.addEventListener('loadedmetadata', () => {
    if (seq !== loadSeq) return;
    if (s > 0 && s < A.duration - 1) A.currentTime = s;
    if (isFinite(A.duration) && Math.abs((tr.dur || 0) - A.duration) > 1) { tr.dur = A.duration; save(true); }
    paintTime();
  }, {once: true});
  if (autoplay) A.play().catch(() => {});
  $('mini').hidden = false;
  paintPlayer(); mediaSession(); save(true);
  return true;
}
async function save(force) {
  if (!cur) return;
  if (!force && Date.now() - lastSave < 5000) return;
  lastSave = Date.now();
  if (A.src && isFinite(A.currentTime) && A.readyState > 0) cur.pos = {t: cur.pos.t, s: A.currentTime};
  try { await DB.put(cur); } catch {}
}
function skip(sec) {
  if (!cur) return;
  const t = A.currentTime + sec;
  if (t < 0 && cur.pos.t > 0) { const prev = cur.pos.t - 1; loadTrack(cur, prev, Math.max(0, (cur.tracks[prev].dur || 0) + t), !A.paused); return; }
  if (isFinite(A.duration) && t >= A.duration) { if (cur.pos.t < cur.tracks.length - 1) loadTrack(cur, cur.pos.t + 1, t - A.duration, !A.paused); return; }
  A.currentTime = Math.max(0, t);
}
function chapter(dir) {
  if (!cur) return;
  if (dir < 0 && A.currentTime > 5) { A.currentTime = 0; return; }
  const n = cur.pos.t + dir;
  if (n >= 0 && n < cur.tracks.length) loadTrack(cur, n, 0, !A.paused || dir > 0);
}
function toggle() { if (!cur) return; A.paused ? A.play().catch(() => {}) : A.pause(); }

function paintPlayer() {
  if (!cur) return;
  const tr = cur.tracks[cur.pos.t] || {};
  const cv = coverURL(cur);
  $('mini-cover').src = $('p-cover').src = cv;
  $('mini-title').textContent = $('p-title').textContent = cur.title;
  $('mini-sub').textContent = tr.title || '';
  $('p-author').textContent = cur.author || '';
  $('p-chapter').textContent = `Chapter ${cur.pos.t + 1} of ${cur.tracks.length}${tr.title ? ' · ' + tr.title : ''}`;
  $('p-speed').textContent = (cur.speed || 1) + '×';
  $('p-read').hidden = !cur.doc;
  $('p-prev').disabled = false;
  $('p-next').disabled = cur.pos.t >= cur.tracks.length - 1;
  paintPlayIcon(); paintTime();
  if (!$('p-sheet').hidden) paintSheet();
}
function paintPlayIcon() {
  const ic = A.paused ? ICON.play : ICON.pause, lbl = A.paused ? 'Play' : 'Pause';
  for (const id of ['p-play', 'mini-play']) { $(id).innerHTML = ic; $(id).setAttribute('aria-label', lbl); }
}
let seeking = false;
function paintTime() {
  if (!cur) return;
  const d = isFinite(A.duration) ? A.duration : (cur.tracks[cur.pos.t]?.dur || 0), c = A.currentTime || 0;
  if (!seeking) $('p-seek').value = d ? Math.round(c / d * 1000) : 0;
  $('p-cur').textContent = fmt(c);
  $('p-left').textContent = '-' + fmt(d - c);
  $('mini-bar').style.width = (d ? c / d * 100 : 0) + '%';
  const tot = totalDur(cur);
  if (tot) {
    const at = cur.tracks.slice(0, cur.pos.t).reduce((a, t) => a + (t.dur || 0), 0) + c;
    const rate = cur.speed || 1;
    $('p-booktime').textContent = `${Math.round(at / tot * 100)}% of book · ${fmtLong((tot - at) / rate)} left${rate !== 1 ? ' at ' + rate + '×' : ''}`;
  } else $('p-booktime').textContent = '';
  if (sleep.mode === 'time') {
    const left = sleep.at - Date.now();
    if (left <= 0) { A.pause(); setSleep(null); toast('Sleep timer: paused'); }
    else $('p-sleep').textContent = `Sleep ${Math.ceil(left / 60000)} min`;
  }
}
function openPlayer() { $('player').hidden = false; document.body.style.overflow = 'hidden'; paintPlayer(); $('p-close').focus(); }
function closePlayer() { $('player').hidden = true; $('p-sheet').hidden = true; document.body.style.overflow = ''; }
function paintSheet() {
  const marks = cur.marks || [];
  $('p-chapters').innerHTML = cur.tracks.map((t, i) => `<li class="${i === cur.pos.t ? 'cur' : ''}"><button data-ch="${i}"><span>${i + 1}. ${esc(t.title)}</span><small>${t.dur ? fmt(t.dur) : ''}</small></button></li>`).join('');
  $('p-marks').innerHTML = marks.length ? marks.map((m, i) => `<li class="mk"><button data-mk="${i}"><span>Chapter ${m.t + 1} · ${fmt(m.s)}</span><small>${new Date(m.at).toLocaleDateString()}</small></button><button class="x" data-rm="${i}" aria-label="Remove bookmark">×</button></li>`).join('')
    : '<li class="small" style="padding:16px 20px">No bookmarks yet. Tap Bookmark while listening to save your place.</li>';
  $('p-chapters').querySelector('.cur')?.scrollIntoView({block: 'center'});
}
function setSleep(mode, mins) {
  sleep = {mode, at: mode === 'time' ? Date.now() + mins * 60000 : 0};
  $('p-sleep').classList.toggle('on', !!mode);
  $('p-sleep').textContent = mode === 'time' ? `Sleep ${mins} min` : mode === 'chapter' ? 'Sleep: end of chapter' : 'Sleep';
}
function mediaSession() {
  if (!('mediaSession' in navigator) || !cur) return;
  const cv = coverURL(cur);
  navigator.mediaSession.metadata = new MediaMetadata({
    title: cur.tracks[cur.pos.t]?.title || cur.title, artist: cur.author || '', album: cur.title,
    artwork: [{src: cv, sizes: '512x512', type: cur.cover?.type || 'image/svg+xml'}]
  });
  const h = {
    play: () => A.play(), pause: () => A.pause(),
    seekbackward: d => skip(-(d.seekOffset || 15)), seekforward: d => skip(d.seekOffset || 30),
    previoustrack: () => chapter(-1), nexttrack: () => chapter(1),
    seekto: d => { A.currentTime = d.seekTime; }
  };
  for (const [k, fn] of Object.entries(h)) { try { navigator.mediaSession.setActionHandler(k, fn); } catch {} }
}

A.addEventListener('timeupdate', () => {
  paintTime(); save();
  if ('mediaSession' in navigator && isFinite(A.duration) && navigator.mediaSession.setPositionState) {
    try { navigator.mediaSession.setPositionState({duration: A.duration, position: Math.min(A.currentTime, A.duration), playbackRate: A.playbackRate}); } catch {}
  }
});
A.addEventListener('play', () => {
  if (pausedAt && Date.now() - pausedAt > 5 * 60000) A.currentTime = Math.max(0, A.currentTime - 10);
  pausedAt = 0; paintPlayIcon(); renderLibraryIfVisible();
});
A.addEventListener('pause', () => { pausedAt = Date.now(); paintPlayIcon(); save(true); renderLibraryIfVisible(); });
A.addEventListener('ended', async () => {
  if (sleep.mode === 'chapter') { setSleep(null); if (cur.pos.t < cur.tracks.length - 1) { await loadTrack(cur, cur.pos.t + 1, 0, false); } toast('Sleep timer: paused at end of chapter'); return; }
  if (cur.pos.t < cur.tracks.length - 1) loadTrack(cur, cur.pos.t + 1, 0, true);
  else { cur.done = true; cur.pos = {t: 0, s: 0}; await DB.put(cur); toast(`Finished “${cur.title}”`); paintPlayIcon(); renderAll(); }
});
A.addEventListener('error', () => { if (cur) toast('This chapter couldn’t be played. The file may be damaged or in an unsupported format.', 5000); });

/* ---------------- navigation & events ---------------- */
const VIEWS = ['library', 'discover', 'import'];
let discoverLoaded = false;
function go(v) {
  if (!VIEWS.includes(v)) v = 'library';
  if (location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
  for (const x of VIEWS) $('view-' + x).hidden = x !== v;
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', b.dataset.view === v);
  if (v === 'discover' && !discoverLoaded) { discoverLoaded = true; search(''); }
  renderAll();
}
const visible = v => !$('view-' + v).hidden;
function renderLibraryIfVisible() { if (visible('library')) renderLibrary(); }
function renderAll() { if (visible('library')) renderLibrary(); if (visible('discover') && lastResults.length) renderResults(); }

document.querySelector('.tabs').addEventListener('click', e => { const b = e.target.closest('[data-view]'); if (b) go(b.dataset.view); });
addEventListener('hashchange', () => { if (!location.hash.startsWith('#add=')) go(location.hash.slice(1)); else location.reload(); });
$('lib-q').addEventListener('input', renderLibrary);
$('lib-sort').addEventListener('change', () => { try { localStorage.setItem('shelf-sort', $('lib-sort').value); } catch {} renderLibrary(); });
$('search-form').addEventListener('submit', e => { e.preventDefault(); search($('search-q').value); });
$('import-form').addEventListener('submit', importBook);
$('url-form').addEventListener('submit', addFromUrl);
$('imp-files').addEventListener('change', e => setImport(e.target.files));
const drop = $('drop');
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); setImport(e.dataTransfer.files); });

document.addEventListener('click', async e => {
  const t = e.target.closest('[data-play],[data-more],[data-get]'); if (!t) return;
  if (t.dataset.get) { addFromArchive(t.dataset.get, t); return; }
  const b = library.find(x => x.id === (t.dataset.play || t.dataset.more)); if (!b) return;
  if (t.dataset.more) bookMenu(b); else play(b, true);
});

$('mini-open').onclick = openPlayer;
$('mini-play').onclick = $('p-play').onclick = toggle;
$('mini-back').onclick = $('p-back').onclick = () => skip(-15);
$('p-fwd').onclick = () => skip(30);
$('p-prev').onclick = () => chapter(-1);
$('p-next').onclick = () => chapter(1);
$('p-close').onclick = closePlayer;
$('p-seek').addEventListener('input', () => { seeking = true; const d = A.duration || 0; $('p-cur').textContent = fmt($('p-seek').value / 1000 * d); });
$('p-seek').addEventListener('change', () => { seeking = false; if (isFinite(A.duration)) A.currentTime = $('p-seek').value / 1000 * A.duration; save(true); });
$('p-speed').onclick = async () => {
  const v = await ask('Playback speed', `<div class="opts">${SPEEDS.map(s => `<button class="btn ${s === (cur.speed || 1) ? 'primary' : ''}" data-val="${s}">${s}×</button>`).join('')}</div>`, [{label: 'Close', val: null}]);
  if (v == null) return;
  cur.speed = +v; A.defaultPlaybackRate = A.playbackRate = cur.speed; paintPlayer(); save(true);
};
$('p-sleep').onclick = async () => {
  const opts = [['5', '5 minutes'], ['15', '15 minutes'], ['30', '30 minutes'], ['45', '45 minutes'], ['60', '1 hour'], ['chapter', 'End of this chapter'], ['off', 'Turn off']];
  const v = await ask('Sleep timer', `<div class="opts">${opts.map(([k, l]) => `<button class="btn" data-val="${k}">${l}</button>`).join('')}</div>`, [{label: 'Close', val: null}]);
  if (v == null) return;
  if (v === 'off') setSleep(null); else if (v === 'chapter') setSleep('chapter'); else setSleep('time', +v);
};
$('p-mark').onclick = async () => {
  if (!cur) return;
  (cur.marks ||= []).push({t: cur.pos.t, s: A.currentTime, at: Date.now()});
  cur.marks.sort((a, b) => a.t - b.t || a.s - b.s);
  await save(true); toast(`Bookmarked chapter ${cur.pos.t + 1} at ${fmt(A.currentTime)}`);
  if (!$('p-sheet').hidden) paintSheet();
};
$('p-read').onclick = () => cur && openReader(cur);
$('p-chapters-btn').onclick = () => { const s = $('p-sheet'); s.hidden = !s.hidden; if (!s.hidden) paintSheet(); };
document.querySelector('.sheet-tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-sheet]'); if (!b) return;
  for (const x of document.querySelectorAll('.sheet-tabs button')) x.setAttribute('aria-selected', x === b);
  $('p-chapters').hidden = b.dataset.sheet !== 'chapters';
  $('p-marks').hidden = b.dataset.sheet !== 'marks';
});
$('p-sheet').addEventListener('click', async e => {
  const ch = e.target.closest('[data-ch]'), mk = e.target.closest('[data-mk]'), rm = e.target.closest('[data-rm]');
  if (ch) { await loadTrack(cur, +ch.dataset.ch, 0, true); $('p-sheet').hidden = true; }
  if (mk) { const m = cur.marks[mk.dataset.mk]; if (m.t === cur.pos.t) A.currentTime = m.s; else await loadTrack(cur, m.t, m.s, true); $('p-sheet').hidden = true; }
  if (rm) { cur.marks.splice(+rm.dataset.rm, 1); await save(true); paintSheet(); }
});
document.addEventListener('keydown', e => {
  if (!cur || e.target.closest('input,select,textarea') || !$('dlg').hidden || !$('reader').hidden) return;
  if (e.key === ' ') { e.preventDefault(); toggle(); }
  else if (e.key === 'ArrowLeft') skip(-15);
  else if (e.key === 'ArrowRight') skip(30);
  else if (e.key === 'Escape' && !$('player').hidden) closePlayer();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) save(true); else resumeDownloads(); });
addEventListener('pagehide', () => save(true));

function netState() { $('net').hidden = navigator.onLine; }
addEventListener('online', () => { netState(); resumeDownloads(); }); addEventListener('offline', netState);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
async function storageWarning() {
  const mobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));
  if (standalone || !mobile) return;
  let persisted = false; try { persisted = await navigator.storage?.persisted?.(); } catch {}
  if (persisted) return;
  try { if (localStorage.getItem('shelf-warned')) return; } catch {}
  $('warn').hidden = false;
}
$('warn-x').onclick = () => { $('warn').hidden = true; try { localStorage.setItem('shelf-warned', '1'); } catch {} };

window.Shelf = {DB, docKey, toast, ask, esc, renderAll, audio: A, toggle, current: () => cur,
  save: b => DB.put(b).catch(() => {}), dropCover: id => { URL.revokeObjectURL(coverUrls.get(id) || ''); coverUrls.delete(id); }};

/* ---------------- start ---------------- */
(async () => {
  netState();
  try { const s = localStorage.getItem('shelf-sort'); if (s) $('lib-sort').value = s; } catch {}
  paintPlayIcon();
  try { await loadLibrary(); }
  catch { $('lib-empty').hidden = false; $('lib-empty').textContent = 'This browser is blocking storage (private browsing?), so books can’t be saved here.'; }
  // one-tap add: …/#add=<archive.org identifier>
  const add = location.hash.match(/^#add=([\w.\-]+)$/);
  go(add ? 'library' : location.hash.slice(1) || 'library');
  if (add) {
    const id = add[1], have = library.find(b => b.id === 'ia:' + id);
    if (have) toast(`“${have.title}” is already in your library`);
    else if (!navigator.onLine) toast('Connect to the internet to add this book');
    else { toast('Adding book to your library…'); addFromArchive(id).then(renderAll); }
  }
  const last = library.filter(b => b.played && !b.done).sort((a, b) => b.played - a.played)[0];
  if (last) await loadTrack(last, last.pos.t, last.pos.s, false, true);
  resumeDownloads();
  storageWarning();
  if (library.length) navigator.storage?.persist?.().catch(() => {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', {updateViaCache: 'none'}).catch(() => {});
})();
}
