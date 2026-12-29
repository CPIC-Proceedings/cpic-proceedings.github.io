{
const $ = id => document.getElementById(id);
const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, "'").replace(/[–—]/g, '-').toLowerCase();
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k != null)); return e; };
const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
const json = async path => { const r = await fetch(path); if (!r.ok) throw Error(`${path}: ${r.status}`); return r.json(); };

let papers = [], years = [], extras = [], topics = [], alias = {}, byId = {};
const text = {};            // id -> {raw: [page], low: [page]}
let textDone = 0, textFiles = 0, textFailed = 0, shown = 60, results = [];
const S = { q: '', year: 0, topic: '', state: '', author: '', sort: '' };

// ---------- search ----------
const terms = q => (fold(q).replace(/[“”„]/g, '"').match(/"[^"]+"|[^\s"]+/g) || [])
  .map(t => t.replace(/"/g, '').replace(/^[^a-z0-9#]+|[^a-z0-9]+$/g, '').trim()).filter(Boolean);
const word = c => c !== undefined && /[a-z0-9]/.test(c);
// Positions where a term starts a word. Terms of up to three letters (ET, SDI) must be the whole word.
function hits(hay, t, max = 1e4) {
  const out = [];
  for (let i = hay.indexOf(t); i >= 0 && out.length < max; i = hay.indexOf(t, i + t.length))
    if (!word(hay[i - 1]) && (t.length > 3 || !word(hay[i + t.length]))) out.push(i);
  return out;
}
function match(p, ts) {
  let score = 0; const doc = text[p.id], pages = new Map();
  for (const t of ts) {
    const inTitle = hits(p.lt, t, 1).length, inAuthor = hits(p.la, t, 1).length;
    let n = 0;
    doc?.low.forEach((pg, i) => { const c = hits(pg, t).length; if (c) { n += c; const m = pages.get(i) || { kinds: 0, c: 0 }; m.kinds++; m.c += c; pages.set(i, m); } });
    if (!inTitle && !inAuthor && !n) return null;
    score += inTitle * 40 + inAuthor * 40 + Math.min(20, 4 * Math.log2(1 + n));
  }
  const best = [...pages].sort((a, b) => b[1].kinds - a[1].kinds || b[1].c - a[1].c || a[0] - b[0]);
  return { p, score, page: best[0]?.[0] ?? -1, count: pages.size };
}
function find() {
  const ts = terms(S.q), who = fold(S.author.trim());
  results = [];
  for (const p of papers) {
    if (S.year && p.y !== S.year) continue;
    if (S.topic !== '' && !(S.topic === 'other' ? !p.k.length : p.k.includes(+S.topic))) continue;
    if (S.state && !p.loc.endsWith(S.state)) continue;
    if (who && !p.g.some(g => fold(g) === who) && !p.la.includes(who)) continue;
    const m = ts.length ? match(p, ts) : { p, score: 0, page: -1, count: 0 };
    if (m) results.push(m);
  }
  const s = S.sort || (ts.length ? 'best' : 'new');
  const order = (a, b) => a.p.i - b.p.i;
  results.sort(s === 'best' ? (a, b) => b.score - a.score || b.p.y - a.p.y || order(a, b)
    : s === 'title' ? (a, b) => a.p.lt.localeCompare(b.p.lt)
    : s === 'old' ? order : (a, b) => b.p.y - a.p.y || order(a, b));
  return { ts, grouped: s === 'new' || s === 'old' };
}

// ---------- drawing ----------
function marked(str, ts) {
  const low = fold(str), out = el('span');
  if (low.length !== str.length) { out.textContent = str; return out; }
  const spans = ts.flatMap(t => hits(low, t).map(i => [i, i + t.length])).sort((a, b) => a[0] - b[0]);
  let at = 0;
  for (const [a, b] of spans) if (a >= at) { out.append(str.slice(at, a), el('mark', { textContent: str.slice(a, b) })); at = b; }
  out.append(str.slice(at)); return out;
}
function snippet(m, ts) {
  const raw = text[m.p.id].raw[m.page], low = text[m.p.id].low[m.page];
  const at = Math.min(...ts.map(t => hits(low, t, 1)[0] ?? Infinity));
  let a = Math.max(0, at - 90), b = Math.min(raw.length, at + 170);
  if (a) a = raw.indexOf(' ', a) + 1; if (b < raw.length) b = Math.max(at + 1, raw.lastIndexOf(' ', b));
  const go = el('button', { textContent: `PDF page ${m.page + 1}`, onclick: () => open(m.p, m.page) });
  return el('p', { className: 'snip' }, go, a ? ' … ' : ' ', marked(raw.slice(a, b), ts), b < raw.length ? ' …' : '', m.count > 1 ? ` (${plural(m.count, 'page')} match)` : '');
}
function row(m, ts, grouped) {
  const p = m.p, by = el('p', { className: 'by' });
  p.a.forEach((a, i) => by.append(i ? ', ' : '', el('button', { textContent: a, title: `Papers by ${p.g[i]}`, onclick: () => set({ author: p.g[i], q: '', year: 0, topic: '', state: '' }) })));
  const title = el('button', { onclick: () => open(p, Math.max(0, m.page)) }); title.append(marked(p.t, ts));
  const pp = p.p ? `${/[–-]/.test(p.p) ? 'Pages' : 'Page'} ${p.p}` : 'Pages unknown';
  return el('article', { className: 'paper' },
    el('div', { className: 'pp', textContent: grouped ? pp : `${p.y}, ${pp.toLowerCase()}` }),
    el('div', {}, el('h3', {}, title), by,
      m.page >= 0 ? snippet(m, ts) : null,
      p.n && S.year ? el('p', { className: 'pn', textContent: `Note: ${p.n}` }) : null));
}
function draw() {
  const { ts, grouped } = find();
  $('sort').options[0].hidden = !S.q; $('sort').value = S.sort || (S.q ? '' : 'new');
  const y = years.find(v => v.y === S.year);
  const n = results.length, filtered = S.q || S.topic || S.state || S.author || S.year;
  $('count').textContent = y && !y.n0 ? `No papers for ${y.y}` : `${plural(n, 'paper')}${S.q ? ` for ${/["“”]/.test(S.q) ? S.q : `“${S.q}”`}` : ''}${S.author ? ` by ${S.author}` : ''}${S.year && !grouped ? ` in ${S.year}` : ''}`;
  $('clear').hidden = !filtered;
  const scans = papers.filter(p => !p.s).length, notes = [];
  if (y && !y.n0) notes.push(y.n);
  if (S.q) {
    if (textDone < textFiles) notes.push(`Still loading paper text: ${textDone} of ${textFiles} years ready. More matches may appear.`);
    else if (textFailed) notes.push(`The text of ${plural(textFailed, 'year')} did not load. Reload the page to search all of it.`);
    if (scans) notes.push(`${scans} scanned papers, mostly from 1989 to 2003, can be found by title and author only for now.`);
  }
  $('note').textContent = notes.join(' '); $('note').hidden = !notes.length;
  const list = document.createDocumentFragment(); let last = 0;
  const tail = yr => { const x = extras.filter(e => e.y === yr); if (S.year && x.length) list.append(el('p', { className: 'extra' }, 'Also in this volume: ', ...x.map(e => el('button', { textContent: e.t, onclick: () => open(e, 0) })))); };
  for (const m of results.slice(0, shown)) {
    if (grouped && m.p.y !== last) {
      const v = years.find(v => v.y === m.p.y); last = m.p.y;
      list.append(el('div', { className: 'yr' }, el('h2', { textContent: v.y }), el('p', { textContent: `${v.loc}, ${v.d.replace('-', '–')}` })));
    }
    list.append(row(m, ts, grouped));
  }
  if (!S.q && last && n <= shown) tail(last);
  if (!n && !(y && !y.n0)) list.append(el('p', { textContent: 'Nothing matches. Try fewer words, or clear the filters.' }));
  $('list').replaceChildren(list);
  $('more').hidden = n <= shown; $('more').textContent = `Show ${Math.min(60, n - shown)} more of ${n - shown}`;
  document.querySelectorAll('#field button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.y === S.year));
}
function set(change) {
  Object.assign(S, change); shown = 60;
  for (const k of ['q', 'topic', 'state', 'author', 'sort']) if ($(k).value !== S[k]) $(k).value = S[k];
  if (location.hash && location.hash !== '#papers') history.replaceState(null, '', '#papers');
  route(false); draw();
}

// Years as center pivot fields: a bigger circle means more papers.
function field() {
  const greens = ['#2f7a35', '#3f8a2c', '#1f6a3d', '#557f22'], most = Math.max(...years.map(y => y.n0));
  const cells = years.map((y, i) => {
    const r = y.n0 ? 28 + 20 * Math.sqrt(y.n0 / most) : 0, a = (i * 67 % 360) * Math.PI / 180, b = a + .9;
    const at = t => `${(50 + r * Math.cos(t)).toFixed(1)} ${(50 + r * Math.sin(t)).toFixed(1)}`;
    const svg = y.n0
      ? `<circle class="crop" cx="50" cy="50" r="${r}" fill="${greens[i * 7 % 4]}"/><path class="wedge" d="M50 50L${at(a)}A${r} ${r} 0 0 1 ${at(b)}Z" fill="#7da63a" opacity=".55"/><path d="M${50 + r * .62 * Math.cos(a)} ${50 + r * .62 * Math.sin(a)}L${at(a)}" stroke="#fff" stroke-width="1.4"/><circle cx="50" cy="50" r="${r * .66}" fill="none" stroke="#fff" stroke-opacity=".16"/>`
      : [...Array(9)].map((_, k) => `<path d="M0 ${k * 12 + 2}H100" stroke="#8a6a25" stroke-opacity=".28" stroke-width="2"/>`).join('');
    return `<button type="button" class="${y.n0 ? '' : 'none'}" data-y="${+y.y}" aria-pressed="false" title="${y.n0 ? y.n0 + ' papers' : 'No papers'}" aria-label="${+y.y}, ${y.n0 ? y.n0 + ' papers' : 'no papers'}"><svg viewBox="0 0 100 100" aria-hidden="true">${svg}</svg><span>${+y.y}</span></button>`;
  });
  $('field').innerHTML = cells.join('') + '<button type="button" class="all" data-y="0" aria-pressed="true"><span>All</span></button>';
  $('field').onclick = e => { const b = e.target.closest('button'); if (b) set({ year: +b.dataset.y === S.year ? 0 : +b.dataset.y }); };
}
function authorsPage() {
  const c = new Map(); papers.forEach(p => new Set(p.g).forEach(g => c.set(g, (c.get(g) || 0) + 1)));
  const last = n => fold(n.replace(/,? (III|Jr\.?)$/, '')).split(' ').pop();
  const names = [...c.keys()].sort((a, b) => last(a).localeCompare(last(b)) || a.localeCompare(b));
  $('authorlist').replaceChildren(...names.map(n => el('option', { value: n })));
  $('authors').replaceChildren(...names.map(n => el('button', { onclick: () => { set({ author: n, q: '', year: 0, topic: '', state: '' }); scrollTo(0, $('view-papers').offsetTop); } }, n, el('b', { textContent: c.get(n) }))));
}

// ---------- reading a paper ----------
let V = null, lib = null, opened = 0;
// Papers from 1989 to 2003 share PDFs: p.b names the shared file and p.o is the paper's first page in it.
const url = p => `pdf/${p.y}/${p.b || p.id.slice(5)}.pdf`;
let held = { url: '', blob: null };   // the last file read, so the next paper in the same file opens at once
const load = src => new Promise((ok, no) => document.head.append(el('script', { src, onload: ok, onerror: () => no(Error('The PDF reader did not load.')) })));
async function alone(p, blob) {   // the paper by itself, cut from a shared file
  if (!p.b) return blob;
  if (!window.PDFLib) await load('vendor/pdf-lib.min.js');
  const from = await PDFLib.PDFDocument.load(await blob.arrayBuffer()), to = await PDFLib.PDFDocument.create();
  (await to.copyPages(from, Array.from({ length: p.pg }, (_, i) => p.o + i))).forEach(g => to.addPage(g));
  to.setTitle(p.t); to.setAuthor(p.a.join(', '));
  return new Blob([await to.save()], { type: 'application/pdf' });
}
const cite = p => `${p.a.join(', ')}. ${p.y}. ${p.t}. In: Proceedings of the Central Plains Irrigation Conference, ${p.loc}, ${years.find(v => v.y === p.y).d.replace('-', '–')}, ${p.y}${p.p ? `, ${/[–-]/.test(p.p) ? 'pp' : 'p'}. ${p.p}` : ''}.`.replace(/([?!])\./g, '$1');
async function open(p, page = 0) {
  const me = ++opened; V?.doc?.destroy(); V?.watch?.disconnect();
  const v = V = { p, page, zoom: 1, boxes: [], ts: p.a ? terms(S.q) : [] };
  $('vt').textContent = p.t; $('vm').textContent = p.a ? `${p.a.join(', ')} · ${p.y}, ${p.loc}` : `${p.y} volume`;
  $('vn').textContent = p.n ? `Note: ${p.n}` : ''; $('vcite').hidden = !p.a; $('vcite').textContent = 'Copy citation'; $('vpg').textContent = '';
  const say = el('p', { textContent: 'Opening the PDF…' }); $('vp').replaceChildren(say);
  if (!$('viewer').open) $('viewer').showModal();
  history.replaceState(null, '', '#p' + p.id);
  try {
    lib ??= load('vendor/pdf.min.js').then(async () => {
      // The worker is fetched and run from a blob so that it also starts inside a sandboxed frame.
      const code = await (await fetch('vendor/pdf.worker.min.js')).blob();
      pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    });
    await lib;
    if (held.url !== url(p)) {
    const r = await fetch(url(p)); if (!r.ok) throw Error('This PDF is not on the site yet.');
    const total = p.kb * 1024, parts = []; let got = 0; const rd = r.body.getReader();
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; if (me !== opened) return rd.cancel(); say.textContent = `Opening the PDF… ${Math.min(99, Math.round(got / total * 100))}%`; }
    held = { url: url(p), blob: new Blob(parts, { type: 'application/pdf' }) };
    }
    v.blob = held.blob; v.first = p.o || 0;
    const doc = await pdfjsLib.getDocument({ data: new Uint8Array(await v.blob.arrayBuffer()), isEvalSupported: false }).promise;
    if (me !== opened) return doc.destroy();
    v.doc = doc; const first = (await doc.getPage(v.first + 1)).getViewport({ scale: 1 }); v.ratio = first.height / first.width;
    v.boxes = Array.from({ length: p.b ? p.pg : doc.numPages }, () => el('div')); $('vp').replaceChildren(...v.boxes); size(v);
    v.watch = new IntersectionObserver(es => es.forEach(e => { const i = v.boxes.indexOf(e.target); if (e.isIntersecting) paint(v, i); else { e.target.replaceChildren(); e.target.z = 0; } }), { root: $('vp'), rootMargin: '900px' });
    v.boxes.forEach(b => v.watch.observe(b)); jump(page);
  } catch (e) { lib = window.pdfjsLib ? lib : null; if (me === opened) { say.textContent = `This paper could not be opened. ${e.message}`; $('vp').replaceChildren(say); } }
}
function size(v) { const w = Math.max(240, ($('vp').clientWidth - 24) * v.zoom); v.w = w; v.boxes.forEach(b => { b.style.width = w + 'px'; b.style.height = w * (b.ratio || v.ratio) + 'px'; }); }
async function paint(v, i) {
  const b = v.boxes[i]; if (b.z === v.w) return; b.z = v.w;
  const pg = await v.doc.getPage(v.first + i + 1), one = pg.getViewport({ scale: 1 }); b.ratio = one.height / one.width; b.style.height = v.w * b.ratio + 'px';
  const css = v.w / one.width, vp = pg.getViewport({ scale: css * Math.min(2, devicePixelRatio || 1) }), c = el('canvas', { width: vp.width, height: vp.height });
  await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise.catch(() => {});
  if (v !== V || b.z !== v.w) return;
  b.replaceChildren(c);
  if (!v.ts.length) return;
  const at = pg.getViewport({ scale: css }), tc = await pg.getTextContent();
  if (v !== V || b.firstChild !== c) return;
  for (const it of tc.items) { const low = fold(it.str || ''); for (const t of v.ts) for (const h of hits(low, t)) {
    const [x, y] = at.convertToViewportPoint(it.transform[4], it.transform[5]), w = it.width * css, k = it.height * css || 12, m = el('i');
    m.style.cssText = `left:${x + w * h / low.length}px;top:${y - k}px;width:${w * t.length / low.length}px;height:${k * 1.2}px`; b.append(m); } }
}
function jump(i) { if (!V?.boxes.length) return; V.page = Math.max(0, Math.min(V.boxes.length - 1, i)); $('vp').scrollTop = V.boxes[V.page].offsetTop - $('vp').offsetTop - 12; tell(); }
function tell() { $('vpg').textContent = `${V.page + 1} of ${V.boxes.length}`; $('vprev').disabled = V.page === 0; $('vnext').disabled = V.page === V.boxes.length - 1; }
$('vp').onscroll = () => { if (!V?.boxes.length) return; const mid = $('vp').scrollTop + $('vp').offsetTop + $('vp').clientHeight / 3; let i = V.boxes.findIndex(b => b.offsetTop + b.offsetHeight > mid); if (i < 0) i = V.boxes.length - 1; if (i !== V.page) { V.page = i; tell(); } };
const zoom = f => { if (!V?.boxes.length) return; const i = V.page; V.zoom = Math.max(.5, Math.min(3, V.zoom * f)); size(V); V.boxes.forEach((b, n) => { if (b.firstChild) paint(V, n); }); jump(i); };
$('vprev').onclick = () => jump(V.page - 1); $('vnext').onclick = () => jump(V.page + 1);
$('vin').onclick = () => zoom(1.25); $('vout').onclick = () => zoom(.8);
$('vx').onclick = () => $('viewer').close();
$('viewer').onclose = () => { opened++; V?.watch?.disconnect(); V?.doc?.destroy(); V = null; $('vp').replaceChildren(); history.replaceState(null, '', '#papers'); route(false); };
$('vcite').onclick = async () => { try { await navigator.clipboard.writeText(cite(V.p)); $('vcite').textContent = 'Copied'; } catch { $('vn').textContent = cite(V.p); } };
// On ordinary web hosting there is no window.claude, so the browser's own download is used.
const plain = { save: async ({ filename, data }) => { const a = el('a', { href: URL.createObjectURL(data), download: filename }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); } };
(window.claude?.use ? window.claude.use('downloads') : Promise.resolve(plain)).then(d => { if (!d) return; $('vsave').hidden = false; $('vsave').onclick = async () => { if (!V?.blob) return; const { p, blob } = V; try { await d.save({ filename: p.f, data: await alone(p, blob) }); } catch (e) { if (V && /reader|load/.test(e?.message)) $('vn').textContent = 'The PDF could not be prepared. Try again.'; } }; }).catch(() => {});

// ---------- pages, input, start ----------
function route(fromHash = true) {
  const h = location.hash.slice(1), view = h === 'authors' || h === 'about' ? h : 'papers';
  for (const v of ['papers', 'authors', 'about']) $('view-' + v).hidden = v !== view;
  document.querySelectorAll('.top nav a').forEach(a => a.hash === '#' + view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  $('field').hidden = view !== 'papers';
  if (fromHash && /^p\d/.test(h) && byId[h.slice(1)]) { if (V?.p.id !== h.slice(1)) open(byId[h.slice(1)]); }
}
addEventListener('hashchange', () => { if ($('viewer').open && !/^#p\d/.test(location.hash)) $('viewer').close(); route(); });
let timer; $('q').oninput = () => { clearTimeout(timer); timer = setTimeout(() => set({ q: $('q').value.trim() }), 250); };
$('form').onsubmit = e => { e.preventDefault(); clearTimeout(timer); set({ q: $('q').value.trim() }); scrollTo({ top: $('view-papers').offsetTop }); };
for (const k of ['topic', 'state', 'sort']) $(k).onchange = () => set({ [k]: $(k).value });
$('author').oninput = () => set({ author: $('author').value });
$('clear').onclick = () => set({ q: '', year: 0, topic: '', state: '', author: '' });
$('more').onclick = () => { shown += 60; draw(); };

async function start(saved) {
  try {
    let al; [papers, years, extras, topics, al] = await Promise.all(['papers', 'years', 'extras', 'topics', 'authors'].map(n => json(`data/${n}.json`)));
    al.forEach(a => alias[a.n] = a.g);
  } catch (e) { $('count').textContent = 'The table of contents did not load. Reload the page to try again.'; return; }
  papers.forEach((p, i) => { p.i = i; p.lt = fold(p.t); p.g = p.a.map(a => alias[a] || a); p.la = fold([...p.a, ...p.g].join(' ; ')); byId[p.id] = p; });
  extras.forEach(e => byId[e.id] = e);
  years.forEach(y => y.n0 = papers.filter(p => p.y === y.y).length);
  topics.forEach((t, i) => $('topic').append(el('option', { value: i, textContent: `${t} (${papers.filter(p => p.k.includes(i)).length})` })));
  $('topic').append(el('option', { value: 'other', textContent: `Other (${papers.filter(p => !p.k.length).length})` }));
  const held = years.filter(y => y.n0);
  $('lede').textContent = `${papers.length} papers from ${held.length} conferences, ${held[0].y} to ${held.at(-1).y}, held in turn by Colorado, Kansas and Nebraska.`;
  $('total').textContent = plural(papers.length, 'paper');
  $('gaps').textContent = years.filter(y => !y.n0).map(y => y.y).join(', ').replace(/, (\d+)$/, ' and $1');
  $('foot').textContent = `${papers.filter(p => p.s).length} of ${papers.length} papers can be searched by their full text.`;
  field(); authorsPage(); if (saved?.S) Object.assign(S, saved.S);
  for (const k of ['q', 'topic', 'state', 'author', 'sort']) $(k).value = S[k];
  route(); draw();
  const ys = [...new Set(papers.filter(p => p.s).map(p => p.y))].reverse(); textFiles = ys.length;
  const next = async () => { while (ys.length) { const y = ys.shift();
    try { for (const d of await json(`text/${y}.json`)) text[d.id] = { raw: d.x, low: d.x.map(fold) }; } catch { textFailed++; }
    textDone++; if (S.q) draw(); } };
  await Promise.all([next(), next(), next(), next()]); document.body.dataset.ready = 1;
}
const hot = window.claude?.hot; hot?.snapshot?.(() => ({ S }));
hot?.ready ? hot.ready(start) : start(hot?.data);
}
