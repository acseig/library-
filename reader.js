'use strict';
// Ebook reader for Shelf: EPUB (epub.js), PDF (pdf.js) and plain text, all from files saved on the device.
{
const $ = id => document.getElementById(id);
const S = () => window.Shelf;
const THEMES = [['paper', 'Paper', '#fbf8f1', '#1d1715'], ['white', 'White', '#ffffff', '#111111'], ['night', 'Night', '#141012', '#e6ddd8']];
let prefs = {size: 100, theme: 'paper'};
try { Object.assign(prefs, JSON.parse(localStorage.getItem('shelf-reader') || '{}')); } catch {}
const savePrefs = () => { try { localStorage.setItem('shelf-reader', JSON.stringify(prefs)); } catch {} };

const loaded = {};
const load = src => loaded[src] ??= new Promise((res, rej) => {
  const s = document.createElement('script'); s.src = src;
  s.onload = res; s.onerror = () => { delete loaded[src]; rej(new Error('The reader couldn’t load. Open Shelf once while online, then try again.')); };
  document.head.append(s);
});

let book = null, view = null, saveTimer = 0;
function persist(now) {
  clearTimeout(saveTimer);
  const b = book; if (!b) return;
  const go = () => { b.doc.read = Date.now(); S().save(b); };
  if (now) go(); else saveTimer = setTimeout(go, 800);
}
function setPos(text, pct) {
  $('r-pos').textContent = text;
  if (pct != null && isFinite(pct)) book.doc.pct = Math.max(0, Math.min(1, pct));
}
function msg(text) { $('r-body').innerHTML = `<p class="r-msg">${S().esc(text)}</p>`; }

async function open(b) {
  const blob = await S().DB.file(S().docKey(b.id));
  if (!blob) { S().toast('This ebook isn’t saved on this device'); return; }
  if (view) close(true);
  book = b;
  $('r-title').textContent = b.title;
  $('reader').hidden = false; document.body.style.overflow = 'hidden';
  applyTheme(); paintAudio();
  $('r-toc').hidden = true; $('r-sheet').hidden = true;
  const body = $('r-body'); body.className = 'r-body'; msg('Opening…');
  try {
    view = await ({pdf: openPdf, epub: openEpub, txt: openTxt}[b.doc.format] || openTxt)(blob, body, b);
  } catch (e) {
    view = null;
    msg(e.message && /reader couldn/.test(e.message) ? e.message : 'This file couldn’t be opened. It may be damaged, protected by DRM, or not really a ' + b.doc.format.toUpperCase() + ' file.');
  }
  $('r-close').focus();
}
function close(quiet) {
  persist(true);
  try { view?.destroy(); } catch {}
  view = null;
  $('r-body').innerHTML = '';
  if (!quiet) { $('reader').hidden = true; $('r-sheet').hidden = true; document.body.style.overflow = $('player').hidden ? '' : 'hidden'; S().renderAll(); book = null; }
}
function applyTheme() {
  const t = THEMES.find(x => x[0] === prefs.theme) || THEMES[0];
  $('reader').dataset.rtheme = t[0]; $('r-theme').textContent = t[1];
  view?.theme?.(t);
}
function paintAudio() {
  const cur = S().current(), A = S().audio;
  const show = !!(book && cur && cur.id === book.id && A.src);
  $('r-play').hidden = !show;
  if (show) {
    $('r-play').innerHTML = A.paused ? '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>';
    $('r-play').setAttribute('aria-label', A.paused ? 'Play audiobook' : 'Pause audiobook');
  }
}
function showToc(items) {
  $('r-toc').hidden = !items.length;
  $('r-toclist').innerHTML = items.map((it, i) => `<li><button data-toc="${i}" style="padding-left:${20 + (it.depth || 0) * 16}px"><span>${S().esc(it.label)}</span></button></li>`).join('');
  $('r-toclist').onclick = e => { const x = e.target.closest('[data-toc]'); if (x) { $('r-sheet').hidden = true; items[x.dataset.toc].go(); } };
}
// a cover for books that have none: first page of a PDF, or the EPUB's own cover image
async function maybeCover(b, makeBlob) {
  if (b.cover || b.coverTried) return;
  b.coverTried = true;
  try { const c = await makeBlob(); if (c && c.size) { b.cover = c; S().dropCover(b.id); } } catch {}
  persist();
}

/* ---------- PDF ---------- */
async function openPdf(blob, body, b) {
  await load('vendor/pdf.min.js');
  const lib = window.pdfjsLib;
  lib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
  const pdf = await lib.getDocument({data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false}).promise;
  const n = pdf.numPages;
  const first = await pdf.getPage(1);
  const v1 = first.getViewport({scale: 1});
  let zoom = prefs.size / 100;
  body.innerHTML = '<div class="pdfpages"></div>';
  const wrap = body.firstChild;
  const pages = [];
  for (let i = 1; i <= n; i++) {
    const d = document.createElement('div');
    d.className = 'pdfpage'; d.dataset.p = i;
    wrap.append(d); pages.push(d);
  }
  const ratio = {}; ratio[1] = v1.height / v1.width;
  const size = () => {
    const w = Math.min(body.clientWidth - 16, 900) * zoom;
    for (const d of pages) { d.style.width = w + 'px'; d.style.height = w * (ratio[d.dataset.p] || ratio[1]) + 'px'; }
  };
  size();
  const rendering = new Map();
  async function render(d) {
    const i = +d.dataset.p;
    if (rendering.has(i)) return;
    const task = {cancelled: false}; rendering.set(i, task);
    try {
      const page = await pdf.getPage(i);
      if (task.cancelled) return;
      const vp0 = page.getViewport({scale: 1});
      if (Math.abs(vp0.height / vp0.width - (ratio[i] || ratio[1])) > .01) { ratio[i] = vp0.height / vp0.width; d.style.height = parseFloat(d.style.width) * ratio[i] + 'px'; }
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const vp = page.getViewport({scale: parseFloat(d.style.width) * dpr / vp0.width});
      const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
      await page.render({canvasContext: c.getContext('2d'), viewport: vp}).promise;
      if (task.cancelled) return;
      d.replaceChildren(c);
    } catch {} finally { if (rendering.get(i) === task) rendering.delete(i); }
  }
  function unrender(d) { const t = rendering.get(+d.dataset.p); if (t) t.cancelled = true; rendering.delete(+d.dataset.p); d.replaceChildren(); }
  const io = new IntersectionObserver(es => { for (const e of es) e.isIntersecting ? render(e.target) : unrender(e.target); }, {root: body, rootMargin: '1200px 0px'});
  pages.forEach(d => io.observe(d));
  let current = Math.min(Math.max(1, +b.doc.pos || 1), n);
  const goTo = (i, smooth) => { current = Math.min(Math.max(1, i), n); pages[current - 1].scrollIntoView({block: 'start', behavior: smooth ? 'smooth' : 'auto'}); };
  const track = () => {
    const top = body.getBoundingClientRect().top + body.clientHeight * .3;
    let best = 1;
    for (const d of pages) { if (d.getBoundingClientRect().top <= top) best = +d.dataset.p; else break; }
    current = best; b.doc.pos = best;
    setPos(`Page ${best} of ${n}`, n > 1 ? (best - 1) / (n - 1) : 1); persist();
  };
  let raf = 0; const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(track); };
  body.addEventListener('scroll', onScroll);
  // redraw every visible page at the new size (re-observing makes the observer report them again)
  const relayout = () => { const keep = current; size(); pages.forEach(unrender); io.disconnect(); goTo(keep); pages.forEach(d => io.observe(d)); };
  let lastW = body.clientWidth;
  const ro = new ResizeObserver(() => { if (Math.abs(body.clientWidth - lastW) > 2) { lastW = body.clientWidth; relayout(); } });
  ro.observe(body);
  requestAnimationFrame(() => { goTo(current); track(); });
  maybeCover(b, async () => {
    const vp = first.getViewport({scale: 400 / v1.width});
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
    await first.render({canvasContext: c.getContext('2d'), viewport: vp}).promise;
    return new Promise(r => c.toBlob(r, 'image/jpeg', .85));
  });
  // contents from the PDF outline, if it has one
  pdf.getOutline().then(async outline => {
    const items = [];
    const walk = async (list, depth) => {
      for (const o of list || []) {
        let page = null;
        try {
          const dest = typeof o.dest === 'string' ? await pdf.getDestination(o.dest) : o.dest;
          if (dest) page = (await pdf.getPageIndex(dest[0])) + 1;
        } catch {}
        if (page) items.push({label: o.title, depth, go: () => goTo(page)});
        if (depth < 2) await walk(o.items, depth + 1);
      }
    };
    await walk(outline, 0);
    showToc(items);
  }).catch(() => {});
  return {
    prev: () => goTo(current - 1, true), next: () => goTo(current + 1, true),
    zoom: dir => { zoom = Math.min(3, Math.max(.6, zoom + dir * .15)); prefs.size = Math.round(zoom * 100); savePrefs(); relayout(); },
    destroy: () => { io.disconnect(); ro.disconnect(); body.removeEventListener('scroll', onScroll); pdf.destroy(); }
  };
}

/* ---------- EPUB ---------- */
async function openEpub(blob, body, b) {
  await load('vendor/jszip.min.js'); await load('vendor/epub.min.js');
  const ep = window.ePub(await blob.arrayBuffer());
  await ep.ready;
  body.innerHTML = ''; body.classList.add('paged');
  const rend = ep.renderTo(body, {width: '100%', height: '100%', flow: 'paginated', spread: 'none', allowScriptedContent: false});
  const theme = t => {
    rend.themes.override('color', t[3]); rend.themes.override('background', t[2]);
    rend.themes.override('font-family', 'Literata, Georgia, serif');
  };
  theme(THEMES.find(x => x[0] === prefs.theme) || THEMES[0]);
  rend.themes.fontSize(prefs.size + '%');
  // swipe and keys inside the book's pages
  rend.hooks.content.register(contents => {
    const doc = contents.document; let x0 = null, y0 = 0;
    doc.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, {passive: true});
    doc.addEventListener('touchend', e => {
      if (x0 == null) return;
      const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) dx < 0 ? rend.next() : rend.prev();
    });
    doc.addEventListener('keydown', e => { if (e.key === 'ArrowRight') rend.next(); if (e.key === 'ArrowLeft') rend.prev(); });
  });
  let chapterLabel = '';
  const label = () => {
    const loc = rend.currentLocation(); if (!loc?.start) return;
    const pct = ep.locations.length() ? ep.locations.percentageFromCfi(loc.start.cfi) : null;
    const page = loc.start.displayed ? `page ${loc.start.displayed.page} of ${loc.start.displayed.total} in chapter` : '';
    setPos([pct != null ? Math.round(pct * 100) + '%' : '', chapterLabel || page].filter(Boolean).join(' · '), pct);
  };
  let toc = [];
  rend.on('relocated', loc => {
    b.doc.pos = loc.start.cfi;
    const sec = toc.find(t => ep.canonical(t.href.split('#')[0]) === ep.canonical(loc.start.href));
    chapterLabel = sec ? sec.label.trim() : '';
    label(); persist();
  });
  try { await rend.display(b.doc.pos || undefined); } catch { await rend.display(); }
  ep.loaded.navigation.then(nav => {
    const items = [];
    const walk = (list, depth) => list.forEach(t => { toc.push(t); items.push({label: t.label.trim(), depth, go: () => rend.display(t.href)}); if (depth < 2 && t.subitems) walk(t.subitems, depth + 1); });
    walk(nav.toc || [], 0);
    showToc(items); label();
  }).catch(() => {});
  // percentages need a pass over the whole book; reuse a saved one when we have it
  (async () => {
    try {
      if (b.doc.locs) ep.locations.load(b.doc.locs);
      else { await ep.locations.generate(1200); b.doc.locs = ep.locations.save(); persist(); }
      label();
    } catch {}
  })();
  maybeCover(b, async () => { const u = await ep.coverUrl(); if (!u) return null; const r = await fetch(u); return r.blob(); });
  let resizeT = 0;
  const ro = new ResizeObserver(() => { clearTimeout(resizeT); resizeT = setTimeout(() => { try { rend.resize(); } catch {} }, 200); });
  ro.observe(body);
  return {
    prev: () => rend.prev(), next: () => rend.next(),
    zoom: dir => { prefs.size = Math.min(220, Math.max(70, prefs.size + dir * 10)); savePrefs(); rend.themes.fontSize(prefs.size + '%'); },
    theme,
    destroy: () => { ro.disconnect(); try { rend.destroy(); } catch {} ep.destroy(); }
  };
}

/* ---------- plain text ---------- */
async function openTxt(blob, body, b) {
  let text = await blob.text();
  if (text.includes('\uFFFD')) { try { text = new TextDecoder('windows-1252').decode(await blob.arrayBuffer()); } catch {} }
  const paras = text.replace(/\r\n?/g, '\n').split(/\n{2,}/);
  const art = document.createElement('article'); art.className = 'txt';
  const items = [];
  const frag = document.createDocumentFragment();
  paras.forEach(t => {
    const p = document.createElement('p'); p.textContent = t; frag.append(p);
    const line = t.trim();
    if (line.length < 80 && /^(chapter|part|book|section|prologue|epilogue|introduction|preface)\b/i.test(line)) items.push({label: line.split('\n')[0], go: () => p.scrollIntoView()});
  });
  art.append(frag); body.replaceChildren(art);
  const setSize = () => { art.style.fontSize = (18 * prefs.size / 100) + 'px'; };
  setSize();
  const track = () => {
    const max = body.scrollHeight - body.clientHeight;
    const pct = max > 0 ? body.scrollTop / max : 1;
    b.doc.pos = pct; setPos(Math.round(pct * 100) + '%', pct); persist();
  };
  const restore = () => { body.scrollTop = (+b.doc.pos || 0) * (body.scrollHeight - body.clientHeight); };
  requestAnimationFrame(() => { restore(); track(); });
  body.addEventListener('scroll', track);
  showToc(items);
  const page = dir => body.scrollBy({top: dir * body.clientHeight * .9, behavior: 'smooth'});
  return {
    prev: () => page(-1), next: () => page(1),
    zoom: dir => { const keep = +b.doc.pos || 0; prefs.size = Math.min(220, Math.max(70, prefs.size + dir * 10)); savePrefs(); setSize(); body.scrollTop = keep * (body.scrollHeight - body.clientHeight); },
    destroy: () => body.removeEventListener('scroll', track)
  };
}

/* ---------- controls ---------- */
$('r-close').onclick = () => close();
$('r-prev').onclick = () => view?.prev();
$('r-next').onclick = () => view?.next();
$('r-smaller').onclick = () => view?.zoom(-1);
$('r-bigger').onclick = () => view?.zoom(1);
$('r-theme').onclick = () => { const i = THEMES.findIndex(x => x[0] === prefs.theme); prefs.theme = THEMES[(i + 1) % THEMES.length][0]; savePrefs(); applyTheme(); };
$('r-toc').onclick = () => { $('r-sheet').hidden = !$('r-sheet').hidden; };
$('r-play').onclick = () => { S().toggle(); };
for (const ev of ['play', 'pause', 'loadstart']) S().audio.addEventListener(ev, () => { if (!$('reader').hidden) paintAudio(); });
document.addEventListener('keydown', e => {
  if ($('reader').hidden || !$('dlg').hidden || e.target.closest('input,select,textarea')) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); view?.next(); }
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); view?.prev(); }
  else if (e.key === 'Escape') { if (!$('r-sheet').hidden) $('r-sheet').hidden = true; else close(); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden && book) persist(true); });

window.Reader = {open, close};
}
