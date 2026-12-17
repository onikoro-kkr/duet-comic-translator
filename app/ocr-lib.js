/* =====================================================================
   Duet 추가 기능 — 만화 서재 (작품 → 화 → 쪽 그림)
   ---------------------------------------------------------------------
   · 새 파일(PDF·그림)은 먼저 쪽을 모두 그림으로 꺼내 보여 주고, 필요 없는 쪽은 ✕로 바로 뺀다.
     작품·화를 정하면 저장 폴더/작품/화/001.jpg… 로 쪽 그림을 저장하고 글자 인식으로 넘어간다.
   · 첫 화면: 작품 폴더들 (몇 화까지 끝났는지, 전체 몇 %인지 진행 막대와 숫자)
     작품을 누르면 화 목록 (화마다 진행 막대·%, 열기 · ZIP · PDF로 내려받기)
   · 한 화를 통째로 ZIP(쪽마다 PNG) 또는 PDF로 내보내기 — 뷰어의 ‘내보내기’에도 있다
   ===================================================================== */
(() => {
'use strict';
const NS = window.DuetOCR; if (!NS) return;
const api = () => NS._api();
const L = (ko, en) => (api()?.UI_LANG || 'ko') === 'ko' ? ko : en;
const $ = (s, el = document) => el.querySelector(s);
const esc = s => api().esc(String(s ?? ''));
const nat = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
let cur = null;                                   // 지금 열어 본 작품 이름 (없으면 작품 목록)
let curEp = null;                                 // 지금 열어 본 화 폴더 (번역 기록 id)
const thumbs = new Map();                         // 그림 경로 → 작은 그림 URL

// ---------- 진행 ----------
const left = e => e.counts?.[0] ?? e.total;
const pctOf = (total, todo) => total ? Math.floor((total - todo) / total * 1000) / 10 : 0;
const isDone = e => e.total > 0 && left(e) === 0;
function bar(c, total){
  const n = total || 1, w = k => (c[k] / n * 100).toFixed(2) + '%';
  return `<div class="lb-bar" title="${esc(L(`확정 ${c[3]} · 수정 ${c[2]} · AI ${c[1]} · 미번역 ${c[0]}`, `Confirmed ${c[3]} · edited ${c[2]} · AI ${c[1]} · untranslated ${c[0]}`))}"><span style="width:${w(3)};background:var(--teal)"></span><span style="width:${w(2)};background:var(--blue)"></span><span style="width:${w(1)};background:var(--amber)"></span></div>`;
}
function sumOf(eps){
  const c = [0, 0, 0, 0]; let total = 0;
  for (const e of eps) { total += e.total; e.counts.forEach((v, k) => c[k] += v); }
  return { c, total };
}
// 몇 화까지 끝났나: 앞에서부터 이어서 끝난 화
function doneUpTo(eps){ let k = 0; while (k < eps.length && isDone(eps[k])) k++; return k; }
function groups(){
  const lib = api().state().lib || [], series = new Map(), others = [], shorts = [];
  for (const e of lib) {
    if (e.oneshot) shorts.push(e);                                  // 단편 만화는 따로
    else if (e.series) { if (!series.has(e.series)) series.set(e.series, []); series.get(e.series).push(e); }
    else others.push(e);
  }
  for (const n of api().settings.libSeries || []) if (!series.has(n)) series.set(n, []);   // 이름만 만들어 둔 작품 (아직 화 없음)
  for (const eps of series.values()) eps.sort((a, b) => nat.compare(a.ep || a.title, b.ep || b.title));
  const list = [...series.entries()].sort((a, b) => (Math.max(0, ...b[1].map(e => e.modified || 0)) || (api().settings.libSeriesT?.[b[0]] || 0)) - (Math.max(0, ...a[1].map(e => e.modified || 0)) || (api().settings.libSeriesT?.[a[0]] || 0)));
  shorts.sort((a, b) => (b.modified || 0) - (a.modified || 0));
  return { series, list, others, shorts };
}
const nextEp = name => { const eps = groups().series.get(name) || []; let mx = 0; for (const e of eps) { const m = /(\d+)/.exec(e.ep || ''); if (m) mx = Math.max(mx, +m[1]); } return `${Math.max(mx, eps.length) + 1}${L('화', '')}` || '1'; };

// ---------- 첫 화면 ----------
function renderHome(el){
  if (!el || !api()) return;
  el.classList.add('lb');
  const { series, list, others, shorts } = groups();
  if (cur && !series.has(cur)) cur = null;
  if (cur) {
    const eps = series.get(cur), e = curEp && eps.find(x => x.id === curEp);
    if (e) return renderEp(el, e); curEp = null;
    return renderSeries(el, cur, eps);
  }
  let h = `<div class="recent-h"><span>${L('만화 서재', 'Comic library')}</span><span class="lb-hb"><span style="font-weight:500">${list.length}${L('개 작품', ' series')}</span>
    <button class="btn line lb-sm" data-lb="import">＋ ${L('새 화 가져오기', 'Add an episode')}</button><button class="btn line lb-sm" data-lb="newSeries" title="${esc(L('빈 작품 폴더를 먼저 만들어 둡니다', 'Create an empty series folder'))}">＋ ${L('새 작품', 'New series')}</button><button class="btn line lb-sm" data-lb="importShort">＋ ${L('단편 가져오기', 'Add a one-shot')}</button></span></div>`;
  if (!list.length) h += `<div class="lb-empty">${L('PDF나 그림을 넣으면 작품 폴더 → 화 폴더로 정리됩니다. 위 상자에 끌어다 놓거나 ‘새 화 가져오기’를 누르세요.', 'Drop a PDF or images above (or press “Add an episode”); they are filed as series → episode folders.')}</div>`;
  else h += `<div class="lb-grid">${list.map(([name, eps]) => {
    const s = sumOf(eps), nd = eps.filter(isDone).length, up = doneUpTo(eps), p = pctOf(s.total, s.c[0]);
    return `<button class="lb-card" data-lb="series" data-s="${esc(name)}">
      <div class="lb-cv">${eps[0]?.cover ? `<img data-cover="${esc(eps[0].cover)}" alt="">` : ''}<span class="lb-fold">📁</span></div>
      <div class="lb-t">${esc(name)}</div>
      <div class="lb-s">${!eps.length ? L('아직 화가 없습니다', 'No episodes yet') : up ? L(`${esc(eps[up - 1].ep || up + '화')}까지 완료`, `Done through ${esc(eps[up - 1].ep || up)}`) : L('번역 중', 'In progress')} · ${L('완료', 'Done')} ${nd} / ${eps.length}${L('화', ' eps')}</div>
      <div class="lb-pr">${bar(s.c, s.total)}<b>${p}%</b></div></button>`;
  }).join('')}</div>`;
  if (shorts.length) {
    const s = sumOf(shorts), nd = shorts.filter(isDone).length;
    h += `<div class="recent-h"><span>${L('단편 만화', 'One-shots')}</span><span style="font-weight:500">${L(`${shorts.length}편 · 완료 ${nd}편 · 전체 ${pctOf(s.total, s.c[0])}%`, `${shorts.length} · ${nd} done · ${pctOf(s.total, s.c[0])}%`)}</span></div>
      <div class="lb-rows">${shorts.map(rowHTML).join('')}</div>`;
  }
  if (others.length) {
    h += `<div class="recent-h"><span>${L('작품에 넣지 않은 작업', 'Not in a series')}</span><span style="font-weight:500">${others.length}${L('개', '')}</span></div>
      <div class="lb-rows">${others.slice(0, 12).map(rowHTML).join('')}</div>`;
  }
  el.innerHTML = h;
  bind(el); loadThumbs(el);
}
function renderSeries(el, name, eps){
  const s = sumOf(eps), nd = eps.filter(isDone).length, up = doneUpTo(eps), p = pctOf(s.total, s.c[0]);
  el.innerHTML = `<div class="lb-head">
      <button class="btn ghost lb-sm" data-lb="back">← ${L('서재', 'Library')}</button>
      <span class="lb-crumb">📁 <b>${esc(name)}</b></span>
      <button class="btn ghost lb-sm" data-lb="renameSeries" title="${esc(L('작품 이름 바꾸기', 'Rename series'))}">✎</button>
      ${eps.length ? '' : `<button class="btn ghost lb-sm" data-lb="dropSeries" title="${esc(L('빈 작품 지우기', 'Remove the empty series'))}">🗑</button>`}
      <span style="flex:1"></span>
      <button class="btn primary lb-sm" data-lb="import" data-s="${esc(name)}">＋ ${L('새 화 추가', 'Add episode')}</button></div>
    ${eps.length ? `<div class="lb-sum"><span>${up ? L(`<b>${esc(eps[up - 1].ep || up)}</b>까지 완료`, `Done through <b>${esc(eps[up - 1].ep || up)}</b>`) : L('아직 끝난 화가 없습니다', 'No finished episode yet')} · ${L('완료', 'Done')} <b>${nd}</b> / ${eps.length}${L('화', ' eps')} · ${L('전체', 'Total')} <b>${p}%</b></span>${bar(s.c, s.total)}</div>
    <div class="lb-grid">${eps.map(e => {
      const pe = pctOf(e.total, left(e)), done = isDone(e);
      return `<div class="lb-card lb-epc${done ? ' done' : ''}" data-id="${esc(e.id)}" data-lb="ep" role="button" tabindex="0">
        <div class="lb-cv">${e.cover ? `<img data-cover="${esc(e.cover)}" alt="">` : ''}<span class="lb-fold">📁</span>${done ? `<span class="lb-done">✓</span>` : ''}</div>
        <div class="lb-t">${esc(e.ep || e.title)}</div>
        <div class="lb-s">${e.pages || 0}${L('쪽', ' p')} · ${e.total}${L('개 말풍선', ' bubbles')}</div>
        <div class="lb-pr">${bar(e.counts, e.total)}<b>${pe}%</b></div>
        <button class="btn ghost lb-sm lb-more" data-lb="more" title="${esc(L('더 보기', 'More'))}">⋯</button></div>`;
    }).join('')}</div>`
    : `<div class="lb-empty">${L('아직 화 폴더가 없습니다. ‘＋ 새 화 추가’로 PDF·그림·압축 파일을 넣으면 화 폴더가 생깁니다. 여기에 파일을 끌어다 놓아도 됩니다.', 'No episode folders yet. Use “＋ Add episode” or drop files here.')}</div>`}`;
  bind(el); loadThumbs(el);
}
// 화 폴더 안: 쪽 그림들 (쪽마다 말풍선·번역 진행)
async function renderEp(el, e){
  const pe = pctOf(e.total, left(e));
  el.innerHTML = `<div class="lb-head">
      <button class="btn ghost lb-sm" data-lb="upEp">← ${esc(e.series)}</button>
      <span class="lb-crumb"><span class="lb-dim">${L('서재', 'Library')} › ${esc(e.series)} ›</span> 📁 <b>${esc(e.ep || e.title)}</b></span>
      <span style="flex:1"></span>
      <button class="btn line lb-sm" data-lb="addPages" title="${esc(L('이 화 뒤에 쪽(그림)을 이어 붙입니다', 'Append pages to this episode'))}">＋ ${L('쪽 추가', 'Add pages')}</button>
      <button class="btn line lb-sm" data-lb="zip">ZIP</button><button class="btn line lb-sm" data-lb="pdf">PDF</button>
      <button class="btn ghost lb-sm" data-lb="more">⋯</button>
      <button class="btn primary lb-sm" data-lb="open">${L('번역하기', 'Translate')}</button></div>
    <div class="lb-sum"><span>${e.pages || 0}${L('쪽', ' pages')} · ${e.total}${L('개 말풍선', ' bubbles')} · ${L('번역', 'Translated')} <b>${pe}%</b>${isDone(e) ? ` · <b style="color:var(--teal)">✓ ${L('완료', 'Done')}</b>` : ''}</span>${bar(e.counts, e.total)}</div>
    <div class="lb-pgv" id="lbPgv" data-id="${esc(e.id)}"><div class="lb-empty">${L('쪽 그림을 읽는 중…', 'Loading pages…')}</div></div>`;
  el.querySelector('.lb-head').dataset.id = e.id;
  bind(el);
  let p = null; try { p = await api().readEntry(e.id); } catch {}
  if (curEp !== e.id || !el.querySelector('#lbPgv')) return;
  const files = p?.scan?.files || [], L0 = p?.scan?.L || [], per = new Map();
  for (const x of p?.segs || []) { const pg = x.ln && L0[x.ln[0]]?.[0]; if (!pg) continue; const c = per.get(pg) || [0, 0]; c[0]++; if ((x.t || '').trim()) c[1]++; per.set(pg, c); }
  $('#lbPgv', el).innerHTML = files.length ? `<div class="lb-pgs lb-pgs-v">${files.map((f, i) => {
    const c = per.get(i + 1) || [0, 0], w = c[0] ? c[1] / c[0] * 100 : 100;
    return `<button class="lb-pg" data-lb="openPg" data-pg="${i + 1}" title="${esc(L('이 쪽을 뷰어에서 열기', 'Open this page in the viewer'))}"><div class="lb-pi"><img data-cover="${esc(f)}" alt=""></div>
      <span><b>${String(i + 1).padStart(3, '0')}</b> <small>${c[0] ? L(`말풍선 ${c[0]} · 번역 ${c[1]}`, `${c[1]}/${c[0]}`) : L('말풍선 없음', 'no bubbles')}</small></span>
      <div class="lb-bar lb-pgbar"><span style="width:${w.toFixed(1)}%;background:${c[0] && c[1] < c[0] ? 'var(--amber)' : 'var(--teal)'}"></span></div></button>`;
  }).join('')}</div>` : `<div class="lb-empty">${L('쪽 그림이 없습니다.', 'No pages.')}</div>`;
  loadThumbs(el);
}
function rowHTML(e){
  const p = pctOf(e.total, left(e)), done = isDone(e);
  return `<div class="lb-row${done ? ' done' : ''}" data-id="${esc(e.id)}">
    <button class="lb-th" data-lb="open" title="${esc(L('열기', 'Open'))}">${e.cover ? `<img data-cover="${esc(e.cover)}" alt="">` : '<span>📄</span>'}</button>
    <button class="lb-info" data-lb="open"><div class="lb-t">${e.oneshot ? `<i class="lb-tag one">${L('단편', 'One-shot')}</i> ` : ''}${esc(e.series ? (e.ep || e.title) : e.title)}${done ? ` <i class="lb-ok">✓ ${L('완료', 'Done')}</i>` : ''}</div>
      <div class="lb-s">${e.pages ? `${e.pages}${L('쪽', ' p')} · ` : ''}${e.total}${L('개 말풍선', ' bubbles')} · ${esc(api().relTime ? api().relTime(e.modified) : '')}</div>
      <div class="lb-pr">${bar(e.counts, e.total)}<b>${p}%</b></div></button>
    <div class="lb-acts">
      <button class="btn line lb-sm" data-lb="open">${L('열기', 'Open')}</button>
      <button class="btn line lb-sm" data-lb="zip" title="${esc(L('이 화를 ZIP(쪽마다 PNG)으로 저장', 'Save this episode as a ZIP of PNG pages'))}">ZIP</button>
      <button class="btn line lb-sm" data-lb="pdf" title="${esc(L('이 화를 PDF 한 개로 저장', 'Save this episode as one PDF'))}">PDF</button>
      <button class="btn ghost lb-sm" data-lb="more" title="${esc(L('더 보기', 'More'))}">⋯</button></div></div>`;
}
function bind(el){
  if (el._lbBound) return; el._lbBound = true;
  el.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-lb]'); if (!b || !el.contains(b)) return;
    const k = b.dataset.lb, id = b.closest('[data-id]')?.dataset.id;
    if (k === 'series') { cur = b.dataset.s; curEp = null; return renderHome(el); }
    if (k === 'back') { cur = curEp = null; return renderHome(el); }
    if (k === 'ep') { if (ev.target.closest('[data-lb="more"]')) return; curEp = id; return renderHome(el); }
    if (k === 'upEp') { curEp = null; return renderHome(el); }
    if (k === 'addPages') { const e = (api().state().lib || []).find(x => x.id === id); return e && importNew(e.series, null, { ep: e.ep }); }
    if (k === 'openPg') { await openEp(id); if (api().state().proj?.id === id) NS.Viewer?.reload?.(+b.dataset.pg); return; }
    if (k === 'newSeries') return newSeries(el);
    if (k === 'dropSeries') { const st = api().settings; st.libSeries = (st.libSeries || []).filter(n => n !== cur); api().saveSettings(); cur = null; return renderHome(el); }
    if (k === 'import') return importNew(b.dataset.s || null, null, b.dataset.s ? { newEp: true } : {});
    if (k === 'importShort') return importNew(null, null, { oneshot: true });
    if (k === 'renameSeries') return renameSeries(cur);
    if (k === 'open') return openEp(id);
    if (k === 'zip' || k === 'pdf') return exportEp(id, k);
    if (k === 'more') return moreMenu(b, id);
  });
}
async function loadThumbs(el){
  const N = api().Native;
  for (const img of el.querySelectorAll('img[data-cover]')) {
    const p = img.dataset.cover;
    if (thumbs.has(p)) { if (thumbs.get(p)) { img.src = thumbs.get(p); img.classList.add('on'); } else img.remove(); continue; }
    if (!N) continue;
    try {
      const r = await N.readPath(p), bm = await createImageBitmap(new Blob([r.data])), k = Math.min(1, 240 / Math.max(bm.width, bm.height));
      const c = document.createElement('canvas'); c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
      c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height); bm.close();
      const url = URL.createObjectURL(await new Promise(res => c.toBlob(res, 'image/jpeg', 0.8)));
      thumbs.set(p, url);
      el.querySelectorAll('img[data-cover]').forEach(i => { if (i.dataset.cover === p) { i.src = url; i.classList.add('on'); } });
    } catch { el.querySelectorAll('img[data-cover]').forEach(i => { if (i.dataset.cover === p) i.remove(); }); }
  }
}

// ---------- 화 열기 · 내보내기 · 메뉴 ----------
async function openEp(id){
  await api().openLib(id);
  if (api().state().proj?.id === id && api().state().proj.scan?.L) NS.Viewer?.show();
}
async function exportEp(id, kind){
  await openEp(id);
  if (api().state().proj?.id !== id) return;
  await new Promise(r => setTimeout(r, 300));
  NS.Viewer?.exportBundle?.(kind);
}
function moreMenu(btn, id){
  const e = (api().state().lib || []).find(x => x.id === id); if (!e) return;
  const N = api().Native;
  const items = [
    ...(e.series ? [[L('화 이름 바꾸기', 'Rename episode'), () => renameEp(e)]] : []),
    [e.series ? L('다른 작품으로 옮기기…', 'Move to another series…') : L('작품에 넣기…', 'Add to a series…'), () => moveEp(e)],
    e.oneshot ? [L('단편 분류 풀기', 'Not a one-shot'), () => api().updateEntry(e.id, { oneshot: false })]
              : [L('단편 만화로 분류', 'Mark as one-shot'), () => api().updateEntry(e.id, { oneshot: true, series: '', ep: '', title: e.series ? e.series : e.title })],
    ...(N && (e.epDir || e.cover) ? [[L('쪽 그림 폴더 열기', 'Open the page folder'), () => N.openFolder(e.epDir || e.cover.replace(/[\\/][^\\/]+$/, ''))]] : []),
    ...(N && e.path ? [[L('번역 기록 파일 위치 보기', 'Show the project file'), () => N.showInFolder(e.path)]] : []),
    [L('삭제…', 'Delete…'), () => removeEp(e), true],
  ];
  popMenu(btn, items);
}
function popMenu(anchor, items){
  document.querySelector('.lb-pop')?.remove();
  const m = document.createElement('div'); m.className = 'pop lb-pop';
  m.innerHTML = items.map(([label, , danger], k) => `<button data-k="${k}" class="${danger ? 'danger' : ''}">${esc(label)}</button>`).join('');
  document.body.append(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(r.right - m.offsetWidth, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = Math.min(r.bottom + 4, innerHeight - m.offsetHeight - 8) + 'px';
  m.onclick = ev => { const b = ev.target.closest('button'); if (!b) return; m.remove(); items[+b.dataset.k][1](); };
  setTimeout(() => document.addEventListener('mousedown', function h(ev){ if (!m.contains(ev.target)) { m.remove(); document.removeEventListener('mousedown', h); } }), 0);
}
const titleOf = (series, ep) => `${series} ${ep}`.trim();
async function renameEp(e){
  const ep = await api().promptBox(L('화 이름 바꾸기', 'Rename episode'), e.ep || ''); if (!ep || ep === e.ep) return;
  await api().updateEntry(e.id, { ep, title: titleOf(e.series, ep) });
}
async function moveEp(e){
  const names = groups().list.map(([n]) => n);
  const series = await api().promptBox(L(`작품 이름 (지금 있는 작품: ${names.join(', ') || '없음'})`, `Series name (existing: ${names.join(', ') || 'none'})`), e.series || names[0] || e.title);
  if (!series || series === e.series) return;
  const ep = e.ep || nextEp(series);
  await api().updateEntry(e.id, { series, ep, title: titleOf(series, ep), oneshot: false });
}
async function newSeries(el){
  const name = (await api().promptBox(L('새 작품 이름', 'New series name'), ''))?.trim(); if (!name) return;
  const st = api().settings;
  if (!groups().series.has(name)) { st.libSeries = [...(st.libSeries || []), name]; st.libSeriesT = { ...(st.libSeriesT || {}), [name]: Date.now() }; api().saveSettings(); }
  cur = name; curEp = null; renderHome(el);
}
async function renameSeries(name){
  const nn = await api().promptBox(L('작품 이름 바꾸기', 'Rename series'), name); if (!nn || nn === name) return;
  const st = api().settings; if ((st.libSeries || []).includes(name)) { st.libSeries = st.libSeries.map(n => n === name ? nn : n); api().saveSettings(); }
  for (const e of groups().series.get(name) || []) await api().updateEntry(e.id, { series: nn, title: e.title === titleOf(name, e.ep) ? titleOf(nn, e.ep) : e.title });
  cur = nn; api().refreshLib();
}
async function removeEp(e){
  const ok = await api().confirmBox(L('화 삭제', 'Delete episode'), L(`“${esc(e.title)}”의 번역 기록${e.epDir ? '과 쪽 그림 폴더' : ''}를 휴지통으로 옮길까요?`, `Move “${esc(e.title)}”${e.epDir ? ' and its page folder' : ''} to the trash?`), L('삭제', 'Delete'), true);
  if (!ok) return;
  await api().removeEntry(e.id);
  if (e.epDir && api().Native) await api().Native.libTrash(e.epDir).catch(() => {});
  api().toast(L('삭제했습니다. 휴지통에서 되살릴 수 있습니다.', 'Deleted. You can restore it from the trash.'), 'ok');
}

// 압축 파일(ZIP·CBZ) 안의 그림 꺼내기 — 파일 이름 순서(폴더 포함) 그대로
const isZip = f => /\.(zip|cbz)$/i.test(f.name);
async function unzipImages(file){
  const buf = new Uint8Array(await file.arrayBuffer()), dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let e = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error(L(`${file.name}: ZIP 파일이 아닙니다.`, `${file.name} is not a ZIP file.`));
  const n = dv.getUint16(e + 10, true), utf8 = new TextDecoder('utf-8', { fatal: true }), cp = new TextDecoder('euc-kr');
  let p = dv.getUint32(e + 16, true); const list = []; let skipped = 0;
  for (let k = 0; k < n && dv.getUint32(p, true) === 0x02014b50; k++) {
    const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), loff = dv.getUint32(p + 42, true);
    const raw = buf.subarray(p + 46, p + 46 + nlen); let name;
    if (flags & 0x800) name = new TextDecoder().decode(raw); else { try { name = utf8.decode(raw); } catch { name = cp.decode(raw); } }   // 윈도우에서 만든 압축은 이름이 CP949인 경우가 많다
    p += 46 + nlen + xlen + clen;
    if (/\/$/.test(name) || /(^|\/)(__MACOSX|\.)/.test(name) || !NS._IMG_EXT.test(name)) continue;
    if (method !== 0 && method !== 8) { skipped++; continue; }
    const s = loff + 30 + dv.getUint16(loff + 26, true) + dv.getUint16(loff + 28, true), data = buf.subarray(s, s + csize);
    list.push({ name, method, data });
  }
  list.sort((a, b) => nat.compare(a.name, b.name));
  const out = [];
  for (const it of list) {
    const bytes = it.method === 0 ? it.data : new Uint8Array(await new Response(new Blob([it.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    const ext = (/\.[^.]+$/.exec(it.name)?.[0] || '.png').toLowerCase(), type = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp', '.avif': 'image/avif' }[ext] || '';
    out.push(new File([bytes], it.name.split('/').pop(), { type }));
  }
  if (skipped) api().toast(L(`${file.name}: 열 수 없는 압축 방식의 그림 ${skipped}장은 건너뛰었습니다.`, `${file.name}: skipped ${skipped} image(s) with an unsupported compression.`), 'err', 6000);
  return out;
}
const shortOf = title => groups().shorts.find(e => e.title === title) || null;
const epOf = (ser, ep) => (groups().series.get(ser) || []).find(e => (e.ep || '') === ep) || null;
const dirOf = e => e?.epDir || (e?.cover ? e.cover.replace(/[\\/][^\\/]+$/, '') : '');

// ---------- 새 화 가져오기 / 있는 화에 쪽 이어 붙이기 ----------
// 그림·압축 파일: 원래 파일 이름 순서대로 1번부터 (‘넣은 순서’로 바꿀 수 있다) · 압축 파일: 안의 파일 이름 순서대로 1번부터 · PDF: 쪽 순서대로
// 이미 있는 화를 고르면 그 화 뒤에 이어 붙이고 번호도 이어서 매긴다 (한 장씩 넣을 때)
async function importNew(series = null, files = null, opt = {}){
  const A = api(), { toast } = A;
  // 서재에서 작품·화 폴더를 열어 둔 채 파일을 넣으면 그 작품(그 화)으로
  if (!series && !opt.oneshot && cur) { series = cur; if (curEp && !opt.ep) { const e = groups().series.get(cur)?.find(x => x.id === curEp); if (e) opt = { ...opt, ep: e.ep }; } }
  files ||= await NS._pickFiles();
  if (!files?.length) return;
  const bad = files.filter(f => /\.(rar|cbr|7z|cb7|tar|alz|egg)$/i.test(f.name));
  if (bad.length) toast(L('RAR·7z 압축은 열 수 없습니다. ZIP(CBZ)으로 압축하거나 풀어서 그림을 넣어 주세요.', 'RAR/7z archives are not supported. Use ZIP (CBZ) or the images themselves.'), 'err', 7000);
  const pdfs = files.filter(NS._isPdf);
  let imgs = [];
  try {
    for (const f of files) {                                    // 넣은 순서 그대로 (압축 파일은 그 자리에 안의 그림을 이름순으로)
      if (NS._isPdf(f)) continue;
      if (isZip(f)) imgs.push(...await unzipImages(f));
      else if (NS._IMG_EXT.test(f.name) || /^image\//.test(f.type)) imgs.push(f);
    }
  } catch (e) { return toast(esc(e.message), 'err', 7000); }
  if (!pdfs.length && !imgs.length) return bad.length ? null : toast(L('PDF · 그림(JPG·PNG·WEBP 등) · ZIP(CBZ) 파일만 열 수 있습니다.', 'Only PDF, image or ZIP (CBZ) files can be opened.'), 'err');
  if (pdfs.length > 1 || (pdfs.length && imgs.length)) return toast(L('PDF는 한 번에 한 개만, 그림·압축 파일은 그것끼리만 고를 수 있습니다.', 'Choose a single PDF, or images/ZIPs only.'), 'err');
  let src;
  try { src = pdfs.length ? await NS._pdfSource(await pdfs[0].arrayBuffer()) : NS._imageSource(imgs.map(f => async () => f)); }
  catch (e) { return toast(esc(e.message), 'err', 6000); }
  const isPdf = !!pdfs.length, base = (pdfs[0] || files.find(isZip) || imgs[0]).name.replace(/\.[^.]+$/, '');
  const names = groups().list.map(([n]) => n);
  // 그림을 몇 장만 넣으면(한 장씩 끊어 넣기) 새 화가 아니라 마지막 화에 이어 붙이는 것이 기본
  const few = !isPdf && !files.some(isZip) && imgs.length <= 3 && !opt.oneshot && !opt.newEp;
  const s0 = series || (few && names.length ? groups().list[0][0] : null) || (names.includes(base) ? base : base.replace(/[\s_\-]*(第?\d+\s*(화|話|巻|권|ep\.?|vol\.?)?)$/i, '').trim() || base);
  const pages = Array.from({ length: src.count }, (_, i) => ({ n: i + 1, url: '', on: true, name: isPdf ? '' : imgs[i].name }));
  let order = pages.slice();                                    // 화면·번호 순서 (끌어서 바꿀 수 있다)
  // 그림을 한꺼번에 여러 장 넣으면 압축 파일처럼 원래 파일 이름 순서대로 1번부터 (‘넣은 순서’ 버튼으로 바꿀 수 있다)
  if (!isPdf && !files.some(isZip)) order.sort((a, b) => nat.compare(a.name, b.name));
  const removed = [];
  let closed = false, epTouched = !!opt.ep, started = false;
  const defEp = ser => { const eps = groups().series.get(ser) || []; return few && eps.length ? eps[eps.length - 1].ep : nextEp(ser); };
  const m = A.modal({
    title: L('쪽 고르기', 'Choose pages'),
    body: `<div class="lb-imp">
      <div class="grid2">
        <label class="fld"><span id="lbSerLbl">${L('작품', 'Series')}</span><input class="inp" id="lbSer" list="lbSerList" value="${esc(s0)}"><datalist id="lbSerList">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist></label>
        <label class="fld" id="lbEpWrap"><span>${L('화', 'Episode')}</span><input class="inp" id="lbEp" list="lbEpList" value="${esc(opt.ep || defEp(s0))}"><datalist id="lbEpList"></datalist></label>
      </div>
      <label class="chk lb-one"><input type="checkbox" id="lbOne"${opt.oneshot ? ' checked' : ''}> ${L('단편 만화 (화 없이 한 편으로 끝나는 만화 — 서재의 ‘단편 만화’에 따로 모입니다)', 'One-shot (a single-story comic with no episodes — kept under “One-shots”)')}</label>
      <div class="lb-app" id="lbApp"></div>
      <div class="lb-imp-bar"><span id="lbCnt"></span><span style="flex:1"></span>
        ${isPdf ? '' : `<button class="btn ghost lb-sm" id="lbByName" title="${esc(L('파일 이름 순서로 다시 늘어놓기', 'Re-order by file name'))}">${L('파일 이름순', 'By name')}</button><button class="btn ghost lb-sm" id="lbByIn" title="${esc(L('넣은 순서로 되돌리기', 'Back to the order you added them'))}">${L('넣은 순서', 'As added')}</button>`}
        <button class="btn ghost lb-sm" id="lbUndo" disabled title="${esc(L('마지막으로 뺀 쪽 되살리기 (Ctrl+Z)', 'Bring back the last removed page (Ctrl+Z)'))}">↺ ${L('되살리기', 'Undo')}</button>
        <button class="btn ghost lb-sm" id="lbAll" disabled>${L('모두 되살리기', 'Restore all')}</button></div>
      <div class="lb-pgs" id="lbPgs"></div>
      <div class="note" style="margin-top:10px">${L('번호는 보이는 순서대로 1번부터 매겨 <b>001, 002…</b> 로 저장합니다 (끌어서 순서를 바꿀 수 있습니다). 필요 없는 쪽은 ✕로 빼세요. 이미 있는 화를 고르면 그 화 뒤에 이어 붙이고 번호도 이어집니다.', 'Pages are numbered 1, 2… in the order shown and saved as <b>001, 002…</b> (drag to re-order). Press ✕ to drop a page. Choosing an existing episode appends to it and continues the numbering.')}</div></div>`,
    foot: `<button class="btn line" data-close>${L('취소', 'Cancel')}</button><button class="btn primary" id="lbGo">${L('다음 — 글자 인식', 'Next — recognize text')}</button>`,
    onMount: (el, close) => {
      const grid = $('#lbPgs', el);
      const one = () => $('#lbOne', el).checked;
      const target = () => { const ser = $('#lbSer', el).value.trim(), ep = $('#lbEp', el).value.trim(); return one() ? { ser, ep: '', e: shortOf(ser), one: true } : { ser, ep, e: epOf(ser, ep) }; };
      const start = () => { const { e } = target(); return e ? (e.pages || 0) : 0; };
      const draw = () => {
        const on = order.filter(p => p.on), s = start(), { ser, ep, e, one: isOne } = target();
        $('#lbSerLbl', el).textContent = isOne ? L('제목', 'Title') : L('작품', 'Series');
        $('#lbEpWrap', el).style.visibility = isOne ? 'hidden' : '';
        grid.innerHTML = on.map((p, k) => `<div class="lb-pg" draggable="true" data-n="${p.n}"><div class="lb-pi">${p.url ? `<img src="${p.url}" alt="" draggable="false">` : '<i class="lb-spin"></i>'}</div><span><b>${String(s + k + 1).padStart(3, '0')}</b>${p.name ? ` <small title="${esc(p.name)}">${esc(p.name)}</small>` : isPdf ? ` <small>p.${p.n}</small>` : ''}</span><button class="lb-x" data-x="${p.n}" title="${esc(L('이 쪽 빼기', 'Remove this page'))}">✕</button></div>`).join('');
        $('#lbCnt', el).innerHTML = L(`전체 ${pages.length}쪽 · <b>${on.length}쪽</b> 사용${removed.length ? ` · ${removed.length}쪽 뺌` : ''}`, `${pages.length} pages · <b>${on.length}</b> kept${removed.length ? ` · ${removed.length} removed` : ''}`);
        $('#lbUndo', el).disabled = $('#lbAll', el).disabled = !removed.length;
        $('#lbGo', el).disabled = !on.length;
        const eps = isOne ? [] : groups().series.get(ser) || [], last = eps[eps.length - 1];
        $('#lbEpList', el).innerHTML = eps.map(x => `<option value="${esc(x.ep)}">`).join('');
        $('#lbApp', el).innerHTML = isOne
          ? (e ? `<span class="lb-tag">${L('이어 붙이기', 'Append')}</span> ${L(`단편 <b>${esc(ser)}</b>이(가) 이미 있습니다 — 지금 ${e.pages}쪽 뒤에 <b>${String(s + 1).padStart(3, '0')}</b>번부터 이어 붙입니다.`, `One-shot <b>${esc(ser)}</b> exists — appending from <b>${String(s + 1).padStart(3, '0')}</b>.`)}`
               : `<span class="lb-tag one">${L('단편', 'One-shot')}</span> ${L(`<b>단편 / ${esc(ser || '?')}</b> 폴더를 새로 만듭니다.`, `Creates the folder <b>One-shots / ${esc(ser || '?')}</b>.`)}`)
          : e
          ? `<span class="lb-tag">${L('이어 붙이기', 'Append')}</span> <button class="btn ghost lb-sm" id="lbNewEp" style="order:9">${L(`새 화(${esc(nextEp(ser))})로 만들기`, `Make a new episode (${esc(nextEp(ser))})`)}</button> ${L(`<b>${esc(ep)}</b>가 이미 있습니다 — 지금 ${e.pages}쪽 뒤에 <b>${String(s + 1).padStart(3, '0')}</b>번부터 이어 붙입니다.`, `<b>${esc(ep)}</b> exists — appending after its ${e.pages} pages, from <b>${String(s + 1).padStart(3, '0')}</b>.`)}`
          : `<span class="lb-tag new">${L('새 화', 'New')}</span> ${L(`<b>${esc(ser || '?')} / ${esc(ep || '?')}</b> 폴더를 새로 만듭니다.`, `Creates the folder <b>${esc(ser || '?')} / ${esc(ep || '?')}</b>.`)}${last ? ` <button class="btn ghost lb-sm" id="lbLast">${L(`마지막 화(${esc(last.ep)})에 이어 붙이기`, `Append to the last episode (${esc(last.ep)})`)}</button>` : ''}`;
        $('#lbGo', el).textContent = e ? L('다음 — 이어 붙이고 글자 인식', 'Next — append and recognize') : L('다음 — 글자 인식', 'Next — recognize text');
      };
      draw();
      grid.addEventListener('click', ev => { const x = ev.target.closest('[data-x]'); if (!x) return; const p = pages[+x.dataset.x - 1]; p.on = false; removed.push(p); draw(); });
      // 끌어서 순서 바꾸기
      let drag = null;
      grid.addEventListener('dragstart', ev => { const it = ev.target.closest('.lb-pg'); if (!it) return; drag = +it.dataset.n; it.classList.add('dragging'); ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', String(drag)); });
      grid.addEventListener('dragover', ev => { if (drag == null) return; ev.preventDefault(); ev.stopPropagation(); const it = ev.target.closest('.lb-pg'); grid.querySelectorAll('.lb-pg.mark-l, .lb-pg.mark-r').forEach(x => x.classList.remove('mark-l', 'mark-r')); if (it && +it.dataset.n !== drag) { const r = it.getBoundingClientRect(); it.classList.add(ev.clientX < r.left + r.width / 2 ? 'mark-l' : 'mark-r'); } });
      grid.addEventListener('drop', ev => {
        if (drag == null) return; ev.preventDefault(); ev.stopPropagation();
        const it = ev.target.closest('.lb-pg'), from = order.findIndex(p => p.n === drag);
        if (it && +it.dataset.n !== drag) {
          const r = it.getBoundingClientRect(), after = ev.clientX >= r.left + r.width / 2, [mv] = order.splice(from, 1);
          let to = order.findIndex(p => p.n === +it.dataset.n); if (after) to++;
          order.splice(to, 0, mv);
        }
        drag = null; draw();
      });
      grid.addEventListener('dragend', () => { drag = null; grid.querySelectorAll('.dragging, .mark-l, .mark-r').forEach(x => x.classList.remove('dragging', 'mark-l', 'mark-r')); });
      const undo = () => { const p = removed.pop(); if (p) { p.on = true; draw(); } };
      $('#lbUndo', el).onclick = undo;
      $('#lbAll', el).onclick = () => { removed.splice(0).forEach(p => p.on = true); draw(); };
      if (!isPdf) {
        $('#lbByName', el).onclick = () => { order.sort((a, b) => nat.compare(a.name, b.name)); draw(); };
        $('#lbByIn', el).onclick = () => { order.sort((a, b) => a.n - b.n); draw(); };
      }
      $('#lbApp', el).addEventListener('click', ev => { if (ev.target.closest('#lbNewEp')) { $('#lbEp', el).value = nextEp(target().ser); epTouched = true; return draw(); } });
      $('#lbApp', el).addEventListener('click', ev => { if (ev.target.closest('#lbLast')) { const eps = groups().series.get(target().ser) || []; $('#lbEp', el).value = eps[eps.length - 1].ep; epTouched = true; draw(); } });
      el.addEventListener('keydown', ev => { if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !/^(INPUT|TEXTAREA)$/.test(ev.target.tagName)) { ev.preventDefault(); undo(); } });
      $('#lbSer', el).addEventListener('input', () => { if (!epTouched) $('#lbEp', el).value = defEp($('#lbSer', el).value.trim()); draw(); });
      $('#lbEp', el).addEventListener('input', () => { epTouched = true; draw(); });
      $('#lbOne', el).addEventListener('change', draw);
      // 작은 그림 만들기 (한 장씩)
      (async () => {
        for (const p of pages) {
          if (closed) return;
          try { const c = await src.canvas(p.n, { max: 260 }); p.url = c.toDataURL('image/jpeg', 0.8); c.width = c.height = 0; } catch { p.url = ''; }
          const im = grid.querySelector(`.lb-pg[data-n="${p.n}"] .lb-pi`); if (im && p.url) im.innerHTML = `<img src="${p.url}" alt="" draggable="false">`;
        }
      })();
      $('#lbGo', el).onclick = async () => {
        const { ser: s1, ep: e1, e: into, one: isOne } = target(), ser = s1 || base, ep = isOne ? '' : (e1 || nextEp(ser)), keep = order.filter(p => p.on);
        if (!keep.length) return;
        const N = A.Native, lib = A.settings.libraryDir;
        if (into && (into.mode !== 'manga' || !dirOf(into) || !N)) return toast(L('이 화에는 이어 붙일 수 없습니다 (그림으로 만든 만화 화만 됩니다). 다른 화 이름을 쓰세요.', 'Pages can only be appended to comic episodes made from images. Use another episode name.'), 'err', 7000);
        const go = $('#lbGo', el); go.disabled = true; el.querySelectorAll('button, input').forEach(b => b.disabled = true);
        try {
          const dir = into ? dirOf(into) : (N && lib ? (isOne ? await N.libEpDir(lib, L('단편', 'One-shots'), ser) : await N.libEpDir(lib, ser, ep)) : '');
          const s = into ? (into.pages || 0) : 0, out = [];
          for (let k = 0; k < keep.length; k++) {
            go.textContent = L(`쪽 그림 저장 중… ${k + 1} / ${keep.length}`, `Saving pages… ${k + 1} / ${keep.length}`);
            const p = keep[k], num = String(s + k + 1).padStart(3, '0');
            let blob, name;
            if (isPdf) { const c = await src.canvas(p.n, { max: 2600 }); blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92)); c.width = c.height = 0; name = num + '.jpg'; }
            else { const f = imgs[p.n - 1]; blob = f; name = num + (/\.[^.]+$/.exec(f.name)?.[0] || '.png').toLowerCase(); }
            const file = new File([blob], name, { type: blob.type });
            if (dir) file.duetPath = await N.libPutFile(dir, name, await blob.arrayBuffer());
            out.push(file);
          }
          started = true; close(); src.close();
          if (into) NS._appendPages(into.id, out);
          else NS._pickNew(out, isOne ? { title: ser, oneshot: true, epDir: dir } : { title: titleOf(ser, ep), series: ser, ep, epDir: dir });
        } catch (e) { toast(L('쪽 그림을 저장하지 못했습니다: ', 'Could not save the pages: ') + esc(e.message), 'err', 8000); draw(); el.querySelectorAll('button, input').forEach(b => b.disabled = false); }
      };
    },
  });
  m.el?.classList?.add('lb-wide');
  const obs = new MutationObserver(() => { if (!document.body.contains(m.el)) { obs.disconnect(); closed = true; if (!started) src.close(); } });
  obs.observe(document.body, { childList: true });
}

// ---------- ZIP · PDF 만들기 ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = u8 => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
// files: [{ name, data: Uint8Array }] → 압축하지 않고 담은 ZIP (그림은 이미 압축돼 있다)
function zip(files){
  const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
  const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)), dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate());
  for (const f of files) {
    const nm = enc.encode(f.name), crc = crc32(f.data), n = f.data.length;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, dt, true); h.setUint16(12, dd, true); h.setUint32(14, crc, true); h.setUint32(18, n, true); h.setUint32(22, n, true); h.setUint16(26, nm.length, true);
    parts.push(new Uint8Array(h.buffer), nm, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint16(12, dt, true); c.setUint16(14, dd, true); c.setUint32(16, crc, true); c.setUint32(20, n, true); c.setUint32(24, n, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
    cen.push(new Uint8Array(c.buffer), nm);
    off += 30 + nm.length + n;
  }
  const csz = cen.reduce((a, b) => a + b.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csz, true); e.setUint32(16, off, true);
  return concat([...parts, ...cen, new Uint8Array(e.buffer)]);
}
// pages: [{ jpeg: Uint8Array, w, h }] → 쪽마다 그림 한 장인 PDF (150dpi 기준 크기)
function pdf(pages){
  const enc = new TextEncoder(), out = [], xref = []; let off = 0;
  const put = x => { const b = typeof x === 'string' ? enc.encode(x) : x; out.push(b); off += b.length; };
  const obj = (id, body) => { xref[id] = off; put(`${id} 0 obj\n`); body(); put('\nendobj\n'); };
  const n = pages.length, kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  put('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => put(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`));
  pages.forEach((p, i) => {
    const id = 3 + i * 3, W = +(p.w * 72 / 150).toFixed(2), H = +(p.h * 72 / 150).toFixed(2), cs = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    obj(id, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`));
    obj(id + 1, () => { put(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`); put(p.jpeg); put('\nendstream'); });
    obj(id + 2, () => put(`<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`));
  });
  const xo = off, cnt = 3 + n * 3;
  put(`xref\n0 ${cnt}\n0000000000 65535 f \n` + Array.from({ length: cnt - 1 }, (_, i) => String(xref[i + 1]).padStart(10, '0') + ' 00000 n \n').join(''));
  put(`trailer\n<< /Size ${cnt} /Root 1 0 R >>\nstartxref\n${xo}\n%%EOF\n`);
  return concat(out);
}
function concat(arr){ const n = arr.reduce((a, b) => a + b.length, 0), u = new Uint8Array(n); let o = 0; for (const b of arr) { u.set(b, o); o += b.length; } return u; }

const css = `
#recentWrap.lb .lb-hb{display:flex;align-items:center;gap:10px}
.lb-sm{height:28px;padding:0 10px;font-size:12px}
.lb-empty{padding:18px;border:1px dashed var(--line2);border-radius:12px;color:var(--ink3);font-size:13px;text-align:center}
.lb-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:12px}
.lb-card{display:flex;flex-direction:column;text-align:left;padding:10px;border-radius:13px;border:1px solid var(--line);background:var(--card);min-width:0;transition:border-color .15s,transform .15s,box-shadow .15s}
.lb-card:hover{border-color:var(--accent);transform:translateY(-1px);box-shadow:var(--shadow)}
.lb-cv{position:relative;aspect-ratio:3/4;border-radius:9px;background:var(--bg2);overflow:hidden;margin-bottom:8px;display:flex;align-items:center;justify-content:center}
.lb-cv img{width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .2s}
.lb-cv img.on{opacity:1}
.lb-fold{position:absolute;left:7px;top:6px;font-size:20px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.3))}
.lb-t{font-weight:700;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lb-s{font-size:11.5px;color:var(--ink3);margin:3px 0 7px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lb-pr{display:flex;align-items:center;gap:8px}
.lb-pr b{font-size:12px;min-width:42px;text-align:right;font-variant-numeric:tabular-nums}
.lb-bar{flex:1;height:6px;border-radius:4px;background:var(--line2);overflow:hidden;display:flex}
.lb-bar span{height:100%}
.lb-head{display:flex;align-items:center;gap:8px;margin:34px 0 10px}
.lb-crumb{font-size:15px}
.lb-sum{display:flex;flex-direction:column;gap:7px;padding:12px 14px;border-radius:12px;background:var(--card);border:1px solid var(--line);margin-bottom:10px;font-size:13px}
.lb-sum .lb-bar{height:8px}
.lb-rows{display:flex;flex-direction:column;gap:8px}
.lb-row{display:flex;align-items:center;gap:12px;padding:8px 10px;border-radius:12px;border:1px solid var(--line);background:var(--card)}
.lb-row.done{border-color:var(--teal)}
.lb-th{flex:none;width:44px;height:58px;border-radius:6px;background:var(--bg2);overflow:hidden;display:flex;align-items:center;justify-content:center;padding:0}
.lb-th img{width:100%;height:100%;object-fit:cover;opacity:0}
.lb-th img.on{opacity:1}
.lb-info{flex:1;min-width:0;text-align:left;background:none;padding:0}
.lb-info .lb-s{margin:2px 0 6px}
.lb-ok{font-style:normal;font-size:11px;color:var(--teal);margin-left:4px}
.lb-acts{display:flex;gap:4px;flex:none}
.modal.lb-wide,.lb-wide .modal{width:min(980px,94vw)!important;max-width:none!important}
.lb-imp-bar{display:flex;align-items:center;gap:6px;margin:4px 0 8px;font-size:13px}
.lb-pgs{display:grid;grid-template-columns:repeat(auto-fill,minmax(108px,1fr));gap:10px;max-height:52vh;overflow:auto;padding:2px}
.lb-pg{position:relative;display:flex;flex-direction:column;align-items:center;gap:3px;font-size:11.5px;color:var(--ink3)}
.lb-pi{width:100%;aspect-ratio:3/4;border-radius:7px;background:var(--bg2);border:1px solid var(--line);overflow:hidden;display:flex;align-items:center;justify-content:center}
.lb-pi img{width:100%;height:100%;object-fit:contain;background:#fff}
.lb-x{position:absolute;right:4px;top:4px;width:24px;height:24px;border-radius:50%;background:rgba(0,0,0,.62);color:#fff;font-size:12px;line-height:24px;padding:0;opacity:.85}
.lb-x:hover{background:var(--red);opacity:1}
.lb-pg span{display:flex;gap:4px;align-items:baseline;max-width:100%;overflow:hidden}
.lb-pg span small{font-size:10.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lb-pg[draggable]{cursor:grab}
.lb-pg.dragging{opacity:.35}
.lb-pg.mark-l .lb-pi{box-shadow:-4px 0 0 var(--accent)}
.lb-pg.mark-r .lb-pi{box-shadow:4px 0 0 var(--accent)}
.lb-app{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12.5px;margin:-2px 0 6px;min-height:28px}
.lb-tag{font-size:11px;font-weight:700;padding:2px 7px;border-radius:6px;background:var(--amber-soft);color:var(--amber)}
.lb-epc{position:relative;cursor:pointer}
.lb-epc.done{border-color:var(--teal)}
.lb-epc .lb-more{position:absolute;right:6px;top:6px;background:rgba(255,255,255,.85);height:24px;padding:0 7px}
.lb-done{position:absolute;right:7px;bottom:6px;width:22px;height:22px;border-radius:50%;background:var(--teal);color:#fff;font-size:12px;display:flex;align-items:center;justify-content:center}
.lb-dim{color:var(--ink3);font-size:13px}
.lb-pgs-v{max-height:none;overflow:visible}
.lb-pgs-v .lb-pg{background:none;padding:0;border:0;cursor:pointer}
.lb-pgs-v .lb-pg:hover .lb-pi{border-color:var(--accent)}
.lb-pgs-v .lb-pi img{opacity:0;transition:opacity .2s}
.lb-pgs-v .lb-pi img.on{opacity:1}
.lb-pgbar{width:100%;height:4px;flex:none}
.lb-tag.one{background:var(--blue-soft);color:var(--blue);font-style:normal}
.lb-one{margin:2px 0 6px;font-size:12.5px}
.lb-tag.new{background:var(--teal-soft);color:var(--teal)}
.lb-spin{width:16px;height:16px;border-radius:50%;border:2px solid var(--line2);border-top-color:var(--accent);animation:lbspin .8s linear infinite}
@keyframes lbspin{to{transform:rotate(360deg)}}
`;
const st = document.createElement('style'); st.textContent = css; document.head.append(st);

NS.Lib = { renderHome, importNew, zip, pdf, openEp, exportEp };
// 첫 화면이 먼저 그려졌으면 서재로 다시 그린다
setTimeout(() => { if (api() && !api().state().proj) { const el = document.getElementById('recentWrap'); if (el) renderHome(el); } }, 0);
})();
