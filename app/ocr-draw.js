/* =====================================================================
   Duet 추가 기능 — 만화 뷰어의 레이어 · 펜 · 내보내기
   ---------------------------------------------------------------------
   ocr.js 가 ocr-viewer.js 보다 먼저 불러온다. 뷰어가 NS.Draw.attach(hooks)로 이어 준다.
   쪽마다 레이어를 프로젝트(scan.draw)에 저장한다. 아래에서 위로:
     [원본(또는 글자를 지운) 그림] → ls[0] → ls[1] … (그림 레이어와 ‘글자’ 레이어 하나)
   그림 레이어는 획(stroke)의 목록이라 어떤 크기로 그려도 같은 모양이다.
     획 = { c:'#rrggbb', w: 굵기(쪽 너비의 1/10000), o: 불투명도 0~1, e: 지우개면 1, p:[x,y, x,y …](쪽의 1/10000) }
   바꿀 때마다 앞뒤 상태를 앱의 되돌리기(Ctrl+Z)에 기록한다.
   ===================================================================== */
(() => {
'use strict';
const NS = window.DuetOCR; if (!NS) return;
let H = null;                    // 뷰어가 넘겨 주는 도구
const L = (ko, en) => (NS._api()?.UI_LANG || 'ko') === 'ko' ? ko : en;
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const uid = () => Math.random().toString(36).slice(2, 9);
// 되돌리기용 복사: 객체·배열만 새로 만들고 글자열(AI 지우개 조각 그림 data:URL 등)은 그대로 함께 쓴다
// (JSON으로 복사하면 지울 때마다 그 쪽의 조각 그림을 통째로 두 벌씩 새로 만들어, 많이 지울수록 메모리가 제곱으로 불어났다)
const clone = o => Array.isArray(o) ? o.map(clone) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, clone(v)])) : o;

// ---------- 펜 설정 (앱 설정에 남는다) ----------
const PEN_DEF = { c: '#111111', w: 40, o: 1, ew: 120, hw: 160, recent: ['#111111', '#ffffff', '#e53935', '#1e88e5'] };
const pen = () => { const s = NS._api().settings; return s.pen = { ...PEN_DEF, ...(s.pen || {}) }; };
const savePen = () => NS._api().saveSettings?.();
function useColor(c){
  const p = pen(); p.c = c;
  p.recent = [c, ...p.recent.filter(x => x !== c)].slice(0, 10);
  savePen();
}

// ---------- 쪽의 레이어 자료 ----------
function data(pg, make){
  const sc = H.scan(); if (!sc) return null;
  const all = sc.draw || (make ? (sc.draw = {}) : null); if (!all) return null;
  let d = all[pg];
  if (!d && make) d = all[pg] = { ls: [{ id: 'text', t: 1, v: 1 }] };
  if (d && !d.ls.some(l => l.t)) d.ls.push({ id: 'text', t: 1, v: 1 });
  return d;
}
const layersOf = pg => data(pg)?.ls || [{ id: 'text', t: 1, v: 1 }];
const textVisible = pg => layersOf(pg).find(l => l.t)?.v !== 0;
// 바꾸기 = 쪽 자료 전체의 앞뒤를 남기는 되돌리기 한 번
function change(pg, label, fn){
  const sc = H.scan(); if (!sc) return;
  const before = sc.draw?.[pg] ? clone(sc.draw[pg]) : null;
  const d = data(pg, true); fn(d);
  const after = clone(d);
  const set = v => { const s = H.scan(); if (!s) return; s.draw = s.draw || {}; if (v) s.draw[pg] = clone(v); else delete s.draw[pg]; invalidate(pg); refresh(); };
  H.api().commit(label, tx => tx.fn(() => set(after), () => set(before)));
}

// ---------- 획 그리기 ----------
function strokePath(x, s, W, Hh){
  const p = s.p, n = p.length / 2;
  x.lineCap = 'round'; x.lineJoin = 'round';
  x.lineWidth = Math.max(0.5, s.w * W / 10000);
  x.strokeStyle = s.c; x.fillStyle = s.c;
  x.globalAlpha = s.o ?? 1;
  x.globalCompositeOperation = s.e ? 'destination-out' : 'source-over';
  const X = i => p[i * 2] * W / 10000, Y = i => p[i * 2 + 1] * Hh / 10000;
  if (n === 1) { x.beginPath(); x.arc(X(0), Y(0), x.lineWidth / 2, 0, Math.PI * 2); x.fill(); return; }
  x.beginPath(); x.moveTo(X(0), Y(0));
  for (let i = 1; i < n - 1; i++) x.quadraticCurveTo(X(i), Y(i), (X(i) + X(i + 1)) / 2, (Y(i) + Y(i + 1)) / 2);
  x.lineTo(X(n - 1), Y(n - 1)); x.stroke();
}
function paintLayer(canvas, layer){
  const x = canvas.getContext('2d');
  x.save(); x.clearRect(0, 0, canvas.width, canvas.height);
  for (const s of layer.s || []) { x.save(); strokePath(x, s, canvas.width, canvas.height); x.restore(); }
  x.restore();
}

// ---------- AI 지우개로 메운 조각 (원본 그림 바로 위, 모든 레이어 아래) ----------
// 조각 = { x, y, w, h: 쪽의 1/10000, src: 메운 그림(PNG, 칠한 곳 밖은 투명) }
// 지금은 쪽마다 지운 곳을 모두 합친 그림 한 장: 서재 안 쪽이면 그 화 폴더의 ‘지운 그림’ 폴더에 파일(d.hf), 아니면 프로젝트 안(d.hd)
// (예전 방식 d.ps — 조각 목록 — 은 쪽을 열 때 한 장으로 합쳐 옮긴다)
const imgs = new Map();
function imgOf(src, onload){
  let im = imgs.get(src);
  if (!im) {
    im = new Image(); imgs.set(src, im);
    const done = () => { for (const f of im._w || []) f(); im._w = null; };
    im.onload = () => { im._ok = 1; done(); }; im.onerror = () => { im._bad = 1; done(); };
    if (src.startsWith('hf:')) H.api().Native.readPath(src.slice(3)).then(r => { im._url = URL.createObjectURL(new Blob([r.data], { type: 'image/png' })); im.src = im._url; }).catch(() => { im._bad = 1; done(); });
    else im.src = src;
    while (imgs.size > 24) { const [k, o] = imgs.entries().next().value; if (o === im) break; if (o._url) URL.revokeObjectURL(o._url); imgs.delete(k); }
  }
  if (!im._ok && !im._bad && onload) (im._w = im._w || []).push(onload);
  return im._ok ? im : null;
}
const loadImg = src => new Promise(res => { const im = imgOf(src, () => res(imgs.get(src))); if (im || imgs.get(src)?._bad) res(im); });
const HEAL_DIR = '지운 그림';
const pageFile = pg => { const sc = H.scan(); return sc?.files?.[pg - 1] || null; };
const dirOf = f => f.replace(/[\\/][^\\/]+$/, ''), sepOf = f => f.includes('\\') ? '\\' : '/';
function inLibF(f){
  const lib = H.api().settings?.libraryDir; if (!lib || !f) return false;
  const n = v => v.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();
  return n(f).startsWith(n(lib) + '/');
}
function healSrc(d, pg){
  if (d?.hf) { const f = pageFile(pg); if (f) return 'hf:' + dirOf(f) + sepOf(f) + HEAL_DIR + sepOf(f) + d.hf; }
  return d?.hd || null;
}
// 합친 그림을 저장: 서재 안 쪽이면 파일(바뀔 때마다 새 이름 — 되돌리기는 이름만 되돌린다), 아니면 프로젝트 안
async function storeHeal(pg, canvas){
  const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
  const f = pageFile(pg), N = H.api().Native;
  if (f && N?.libPutFile && inLibF(f)) {
    try {
      const tok = String(H.scan().tok?.[pg - 1] ?? pg).replace(/[^\w]/g, ''), name = `${tok}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}.png`;
      await N.libPutFile(dirOf(f) + sepOf(f) + HEAL_DIR, name, new Uint8Array(await blob.arrayBuffer()));
      return { hf: name };
    } catch {}
  }
  return { hd: await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); }) };
}
// 지금 보이는 지운 곳 전부(합친 그림 + 예전 조각)를 W×Hh 캔버스 한 장으로
async function healCanvas(pg, W, Hh){
  const ps = patchesOf(pg), c = document.createElement('canvas'); c.width = W; c.height = Hh;
  await Promise.all(ps.map(q => loadImg(q.src))); paintPatches(c, ps);
  return c;
}
// 예전 조각 목록을 한 장으로 합쳐 옮긴다 (되돌리기 기록 없이 — 보이는 것은 그대로)
const migrating = new Set();
async function migrate(pg, W, Hh){
  const d = data(pg), key = H.api().state().proj?.id + ':' + pg;
  if (!d?.ps?.length || migrating.has(key) || healing) return;
  migrating.add(key);
  try {
    const c = await healCanvas(pg, W, Hh), stored = await storeHeal(pg, c); c.width = c.height = 0;
    const d2 = data(pg); if (!d2?.ps?.length || d2 !== d) return;
    delete d2.ps; delete d2.hd; delete d2.hf; Object.assign(d2, stored);
    H.api().touch?.(); invalidate(pg); syncCanvases();
  } catch {} finally { migrating.delete(key); }
}
// 프로젝트를 처음 열었을 때: 쓰지 않는 옛 판 파일 정리 (휴지통에 간 쪽의 것은 남는다)
const cleaned = new Set();
function cleanOld(){
  const A = H.api(), p = A.state().proj, N = A.Native, lib = A.settings?.libraryDir;
  if (!p?.scan?.files || !N?.healClean || !lib || cleaned.has(p.id)) return; cleaned.add(p.id);
  const by = new Map();                                   // 폴더 → [[쪽 열쇠, 지금 쓰는 파일 이름 | '']]
  p.scan.files.forEach((f, i) => { if (!f || !inLibF(f)) return; const k = dirOf(f), tok = String(p.scan.tok?.[i] ?? i + 1).replace(/[^\w]/g, ''); (by.get(k) || by.set(k, []).get(k)).push([tok, p.scan.draw?.[i + 1]?.hf || '']); });
  for (const [dir, keep] of by) N.healClean(lib, dir, keep).catch(() => {});
}
function paintPatches(canvas, ps, onload){
  const x = canvas.getContext('2d'), W = canvas.width, Hh = canvas.height;
  x.clearRect(0, 0, W, Hh);
  for (const q of ps || []) { const im = imgOf(q.src, onload); if (im) x.drawImage(im, q.x * W / 10000, q.y * Hh / 10000, q.w * W / 10000, q.h * Hh / 10000); }
}
const patchesOf = pg => { const d = data(pg); if (!d) return []; const src = healSrc(d, pg); return (src ? [{ x: 0, y: 0, w: 10000, h: 10000, src }] : []).concat(d.ps || []); };

// ---------- 화면에 붙이기 ----------
// 뷰어가 쪽을 그릴 때 부른다: 레이어마다 캔버스를 만들어 원본 그림과 글자 층 사이·위에 끼운다
let mounted = null;              // { pg, wrap, canvases: Map(id → canvas) }
function mount(wrap, pg, base){
  mounted = { pg, wrap, base, canvases: new Map() };
  for (const q of healPending) if (q.pg === pg) wrap.appendChild(q.ov);      // 지우는 차례를 기다리는 칠한 자리 (쪽을 넘겼다 와도 보이게)
  cleanOld();
  syncCanvases();
  renderPanel();
}
function invalidate(pg){ if (mounted && mounted.pg === pg) { for (const c of mounted.canvases.values()) c._key = ''; if (mounted.patch) mounted.patch._key = ''; } }
function syncCanvases(){
  if (!mounted || !mounted.wrap.isConnected) return;
  const { pg, wrap, canvases } = mounted, base = wrap.querySelector('canvas:not(.dl)'); if (!base) return;
  const ls = layersOf(pg), seen = new Set();
  // AI 지우개 조각: 원본 그림 바로 위 (z-index 0)
  const ps = patchesOf(pg);
  let pc = mounted.patch;
  if (ps.length) {
    if (!pc) { pc = mounted.patch = document.createElement('canvas'); pc.className = 'dl dpatch'; pc.style.zIndex = 0; }
    if (pc.width !== base.width || pc.height !== base.height) { pc.width = base.width; pc.height = base.height; pc._key = ''; }
    const key = ps.length + ':' + ps.map(q => q.src.length + (q.src.startsWith('hf:') ? q.src : '')).join(',');
    if (pc._key !== key) { pc._key = key; paintPatches(pc, ps, () => { pc._key = ''; syncCanvases(); }); }
    if (data(pg)?.ps?.length) migrate(pg, base.width, base.height);
    if (pc.parentNode !== wrap) wrap.insertBefore(pc, base.nextSibling);
  } else if (pc) { pc.remove(); pc.width = pc.height = 0; mounted.patch = null; }
  ls.forEach((l, k) => {
    if (l.t) { const tl = wrap.querySelector('.sv-layer'); if (tl) { tl.style.zIndex = k + 1; tl.style.visibility = l.v === 0 ? 'hidden' : ''; } return; }
    seen.add(l.id);
    let c = canvases.get(l.id);
    if (!c) { c = document.createElement('canvas'); c.className = 'dl'; canvases.set(l.id, c); }
    if (c.width !== base.width || c.height !== base.height) { c.width = base.width; c.height = base.height; c._key = ''; }
    const key = JSON.stringify(l.s?.length) + ':' + (l.s?.length ? l.s[l.s.length - 1].p.length : 0) + ':' + (l._ver || 0);
    if (c._key !== key) { paintLayer(c, l); c._key = key; }
    c.style.zIndex = k + 1; c.style.opacity = l.o ?? 1; c.style.visibility = l.v === 0 ? 'hidden' : '';
    if (c.parentNode !== wrap) wrap.insertBefore(c, wrap.querySelector('.sv-layer'));
  });
  for (const [id, c] of canvases) if (!seen.has(id)) { c.remove(); c.width = c.height = 0; canvases.delete(id); }
}
function refresh(){ syncCanvases(); renderPanel(); H.redrawText?.(); }

// ---------- 레이어 패널 (오른쪽 목록 위) ----------
let panel = null, active = null, open = true;
function panelHTML(){
  return `<div class="dp-h"><button class="dp-tog" data-dp="tog">${open ? '▾' : '▸'} ${L('레이어', 'Layers')}</button><span class="dp-grow"></span>
    <label class="dp-op" title="${L('고른 레이어의 불투명도', 'Opacity of the selected layer')}">${L('불투명도', 'Opacity')} <input type="range" min="5" max="100" step="5" data-dp="op"></label>
    <button data-dp="add" title="${L('새 그림 레이어', 'New drawing layer')}">＋</button></div><div class="dp-list"></div>`;
}
function attachPanel(host){
  panel = host; panel.className = 'dp'; panel.innerHTML = panelHTML();
  open = H.st().lpOpen !== false;
  panel.addEventListener('click', onPanelClick);
  panel.addEventListener('mousedown', onPanelDrag);
  panel.addEventListener('dblclick', e => { const r = e.target.closest('.dp-row[data-id]'); if (r && e.target.closest('.dp-name')) rename(r.dataset.id); });
  panel.addEventListener('input', e => {
    if (e.target.dataset.dp !== 'op') return;
    const l = layersOf(H.page()).find(x => x.id === active); const c = mounted?.canvases.get(active);
    if (c) c.style.opacity = e.target.value / 100;
    if (l && !l.t) l._op = e.target.value / 100;
  });
  panel.addEventListener('change', e => {
    if (e.target.dataset.dp !== 'op') return;
    const pg = H.page(), v = e.target.value / 100;
    change(pg, L('레이어 불투명도', 'Layer opacity'), d => { const l = d.ls.find(x => x.id === active); if (l) { l.o = v; delete l._op; } });
  });
}
function renderPanel(){
  if (!panel) return;
  panel.hidden = !H.visible();
  if (panel.hidden) return;
  $('.dp-tog', panel).textContent = (open ? '▾ ' : '▸ ') + L('레이어', 'Layers');
  const list = $('.dp-list', panel); list.hidden = !open; $('.dp-op', panel).hidden = !open;
  if (!open) return;
  const pg = H.page(), ls = layersOf(pg), boxes = H.textBoxes();
  if (active && !ls.some(l => l.id === active)) active = null;
  let html = '';
  for (let k = ls.length - 1; k >= 0; k--) {
    const l = ls[k], on = l.id === active ? ' on' : '', eye = `<button class="dp-eye${l.v === 0 ? ' off' : ''}" data-dp="eye" title="${L('보이기·숨기기', 'Show/hide')}">${l.v === 0 ? '◌' : '◉'}</button>`;
    const mv = `<button data-dp="up" title="${L('위로', 'Up')}"${k === ls.length - 1 ? ' disabled' : ''}>▲</button><button data-dp="down" title="${L('아래로', 'Down')}"${k === 0 ? ' disabled' : ''}>▼</button>`;
    if (l.t) {
      html += `<div class="dp-row dp-text${on}" data-id="text">${eye}<span class="dp-name">T ${L('글자', 'Text')} <small>${boxes.length}</small></span>${mv}</div>`;
      for (const b of boxes) html += `<div class="dp-row dp-sub${b.sel ? ' on' : ''}" data-box="${b.i}"><button class="dp-eye${b.hv ? ' off' : ''}" data-dp="beye">${b.hv ? '◌' : '◉'}</button><span class="dp-name" title="${esc(b.text)}">${esc(b.text.replace(/\s+/g, ' ').slice(0, 24) || L('(빈 글상자)', '(empty)'))}</span></div>`;
    } else {
      html += `<div class="dp-row${on}" data-id="${l.id}">${eye}<span class="dp-name" title="${L('두 번 눌러 이름 바꾸기', 'Double-click to rename')}">✎ ${esc(l.n)}</span>${mv}<button data-dp="del" title="${L('레이어 지우기', 'Delete layer')}">🗑</button></div>`;
    }
  }
  const np = patchesOf(pg).length ? '' : 0;
  if (np === '') html += `<div class="dp-row dp-heal"><span class="dp-eye">✦</span><span class="dp-name">${L('AI 지우개로 지운 곳', 'AI-erased areas')} <small>${np}</small></span><button data-dp="clearps" title="${L('AI 지우개로 지운 곳을 모두 되돌리기', 'Undo all AI-erased areas')}">🗑</button></div>`;
  html += `<div class="dp-row dp-base"><span class="dp-eye">🔒</span><span class="dp-name">${H.erasedShown() ? L('원본 (글자 지운 그림)', 'Original (lettering erased)') : L('원본 그림', 'Original page')}</span></div>`;
  list.innerHTML = html;
  const a = ls.find(l => l.id === active && !l.t), op = $('[data-dp="op"]', panel);
  op.disabled = !a; op.value = Math.round((a ? a._op ?? a.o ?? 1 : 1) * 100);
}
// 레이어·글상자 줄을 끌어 겹침 순서 바꾸기 (포토샵 레이어 패널처럼). 레이어끼리, 글상자끼리만 옮긴다
let panelDragged = false;
function onPanelDrag(e){
  if (e.button !== 0 || e.target.closest('button, input')) return;
  const row = e.target.closest('.dp-row'); if (!row) return;
  const kind = row.dataset.box != null ? 'box' : row.dataset.id ? 'layer' : null; if (!kind) return;
  const list = row.parentElement, sel = kind === 'box' ? '.dp-sub[data-box]' : '.dp-row[data-id]';
  const y0 = e.clientY; let on = false, mark = null, target = null;
  const rows = () => [...list.querySelectorAll(sel)];
  const move = ev => {
    if (!on) { if (Math.abs(ev.clientY - y0) < 5) return; on = true; row.classList.add('dp-drag'); mark = document.createElement('div'); mark.className = 'dp-mark'; list.append(mark); document.body.classList.add('dp-dragging'); }
    const rs = rows(); target = rs.length;
    for (let k = 0; k < rs.length; k++) { const r = rs[k].getBoundingClientRect(); if (ev.clientY < r.top + r.height / 2) { target = k; break; } }
    const ref = rs[target] || rs[rs.length - 1], rr = ref.getBoundingClientRect(), lr = list.getBoundingClientRect();
    // 글자 레이어 묶음은 그 아래 글상자 줄까지 한 덩어리
    let y = rs[target] ? rr.top : (kind === 'layer' && ref.dataset.id === 'text' ? ([...list.querySelectorAll('.dp-sub')].pop() || ref).getBoundingClientRect().bottom : rr.bottom);
    if (kind === 'layer' && rs[target] && target > 0 && rs[target - 1].dataset.id === 'text') y = rr.top;
    mark.style.top = (y - lr.top + list.scrollTop - 1) + 'px';
  };
  const up = () => {
    removeEventListener('mousemove', move); removeEventListener('mouseup', up);
    row.classList.remove('dp-drag'); mark?.remove(); document.body.classList.remove('dp-dragging');
    if (!on) return;
    panelDragged = true; setTimeout(() => { panelDragged = false; }, 0);
    const rs = rows(), from = rs.indexOf(row); if (from < 0 || target == null) return;
    const order = rs.map(r => kind === 'box' ? +r.dataset.box : r.dataset.id);    // 위에서부터
    const [it] = order.splice(from, 1); order.splice(target > from ? target - 1 : target, 0, it);
    if (order.every((v, k) => v === (kind === 'box' ? +rs[k].dataset.box : rs[k].dataset.id))) return;
    const pg = H.page();
    if (kind === 'layer') return change(pg, L('레이어 순서', 'Layer order'), d => { const by = new Map(d.ls.map(l => [l.id, l])); const next = order.slice().reverse().map(id => by.get(id)).filter(Boolean); if (next.length === d.ls.length) d.ls = next; });
    // 글상자: 위에서부터의 순서를 겹침 값(zo)으로 (큰 값이 위)
    const n = order.length, segs = H.segs();
    H.api().commit(L('글상자 겹침 순서', 'Text box order'), tx => order.forEach((i, k) => { if (segs[i].zo !== n - k) tx.set(i, { zo: n - k }); }), segs[order[0]]?.id);
    H.refreshBoxes?.();
  };
  addEventListener('mousemove', move); addEventListener('mouseup', up);
}
function onPanelClick(e){
  if (panelDragged) return;
  const b = e.target.closest('[data-dp]'), row = e.target.closest('.dp-row'), pg = H.page();
  const a = b?.dataset.dp;
  if (a === 'tog') { open = !open; H.st().lpOpen = open; H.save(); return renderPanel(); }
  if (a === 'add') return addLayer();
  if (a === 'clearps') return change(pg, L('AI 지우개 모두 되돌리기', 'Clear AI-erased areas'), d => { delete d.ps; delete d.hf; delete d.hd; });
  if (row?.dataset.box != null) {
    const i = +row.dataset.box;
    if (a === 'beye') { const x = H.segs()[i]; return H.api().commit(x.hv ? L('글상자 보이기', 'Show text box') : L('글상자 숨기기', 'Hide text box'), tx => tx.set(i, { hv: x.hv ? 0 : 1 }), x.id); }
    return H.selectBox(i);
  }
  const id = row?.dataset.id; if (!id) return;
  if (a === 'eye') return change(pg, L('레이어 보이기·숨기기', 'Toggle layer'), d => { const l = d.ls.find(x => x.id === id); if (l) l.v = l.v === 0 ? 1 : 0; });
  if (a === 'up' || a === 'down') return change(pg, L('레이어 순서', 'Layer order'), d => { const k = d.ls.findIndex(x => x.id === id), j = k + (a === 'up' ? 1 : -1); if (k >= 0 && j >= 0 && j < d.ls.length) [d.ls[k], d.ls[j]] = [d.ls[j], d.ls[k]]; });
  if (a === 'del') {
    const l = layersOf(pg).find(x => x.id === id);
    change(pg, L('레이어 지우기', 'Delete layer'), d => { d.ls = d.ls.filter(x => x.id !== id); });
    if (active === id) active = null;
    return H.api().toast(L(`‘${esc(l?.n || '')}’ 레이어를 지웠습니다. Ctrl+Z로 되돌릴 수 있습니다.`, 'Layer deleted. Ctrl+Z to undo.'));
  }
  active = id; renderPanel();
}
function addLayer(){
  const pg = H.page(), id = uid();
  const n = L('레이어', 'Layer') + ' ' + (layersOf(pg).filter(l => !l.t).length + 1);
  change(pg, L('새 레이어', 'New layer'), d => { const k = d.ls.findIndex(l => l.t); d.ls.splice(k < 0 ? d.ls.length : k, 0, { id, n, v: 1, o: 1, s: [] }); });   // 글자 바로 아래
  active = id; renderPanel();
  return id;
}
function rename(id){
  const pg = H.page(), l = layersOf(pg).find(x => x.id === id); if (!l || l.t) return;
  const row = $(`.dp-row[data-id="${id}"] .dp-name`, panel); if (!row) return;
  const inp = Object.assign(document.createElement('input'), { value: l.n, className: 'dp-ren' });
  row.replaceWith(inp); inp.focus(); inp.select();
  let done = false;
  const fin = ok => { if (done) return; done = true; const v = inp.value.trim(); if (ok && v && v !== l.n) change(pg, L('레이어 이름', 'Rename layer'), d => { const x = d.ls.find(y => y.id === id); if (x) x.n = v.slice(0, 40); }); else renderPanel(); };
  inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') fin(true); if (e.key === 'Escape') fin(false); });
  inp.addEventListener('blur', () => fin(true));
}
// 펜이 그릴 레이어: 고른 그림 레이어, 없으면 맨 위 그림 레이어, 그것도 없으면 새로 만든다
function targetLayer(){
  const ls = layersOf(H.page());
  if (active && ls.some(l => l.id === active && !l.t)) return active;
  for (let k = ls.length - 1; k >= 0; k--) if (!ls[k].t) { active = ls[k].id; return active; }
  return null;
}

// ---------- 펜 · 지우개 · 스포이드 ----------
function pointIn(wrap, e){
  const r = wrap.getBoundingClientRect();
  return [Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * 10000), Math.round(Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) * 10000)];
}
function down(e, wrap, tool){
  if (tool === 'pick') { pick(e, wrap); return; }
  if (tool === 'heal') { heal(e, wrap); return; }
  e.preventDefault();
  const pg = H.page(), p = pen(), erase = tool === 'erase';
  let id = targetLayer();
  if (!id) { if (erase) return H.api().toast(L('지울 그림 레이어가 없습니다.', 'There is no drawing layer to erase.')); id = addLayer(); }
  const l = layersOf(pg).find(x => x.id === id);
  if (l.v === 0) return H.api().toast(L('숨긴 레이어에는 그릴 수 없습니다. 레이어 목록에서 ◌를 눌러 보이게 하세요.', 'The layer is hidden.'));
  const c = mounted?.canvases.get(id); if (!c) return;
  const s = { c: p.c, w: erase ? p.ew : p.w, o: erase ? 1 : p.o, e: erase ? 1 : 0, p: pointIn(wrap, e) };
  const snap = document.createElement('canvas'); snap.width = c.width; snap.height = c.height; snap.getContext('2d').drawImage(c, 0, 0);
  const x = c.getContext('2d');
  const live = () => { x.save(); x.clearRect(0, 0, c.width, c.height); x.drawImage(snap, 0, 0); strokePath(x, s, c.width, c.height); x.restore(); };
  live();
  const move = ev => {
    const q = pointIn(wrap, ev), n = s.p.length;
    if (Math.abs(q[0] - s.p[n - 2]) + Math.abs(q[1] - s.p[n - 1]) < 6) return;
    s.p.push(q[0], q[1]); live(); cursor(ev, wrap, tool);
  };
  const up = () => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', up);
    snap.width = snap.height = 0;
    change(pg, erase ? L('지우개', 'Eraser') : L('펜', 'Pen'), d => { const t = d.ls.find(y => y.id === id); if (t) { t.s = t.s || []; t.s.push(s); t._ver = (t._ver || 0) + 1; } });
  };
  addEventListener('pointermove', move); addEventListener('pointerup', up);
}
// AI 지우개: 칠한 곳을 둘레 그림으로 메운다 (만화로 학습한 LaMa). 결과는 원본 위의 조각으로 남아 되돌리기·내보내기에 들어간다
// 지우는 중에 또 칠하면 거절하지 않고 차례로 줄 세운다 (칠한 자리는 분홍으로 남아 있다가 차례가 오면 지워진다)
let healing = 0, healQ = Promise.resolve();
const healPending = [];
function heal(e, wrap){
  e.preventDefault();
  const base = wrap.querySelector('canvas:not(.dl)'); if (!base) return;
  const pg = H.page(), W = base.width, Hh = base.height, s = { c: '#ff2d6f', w: pen().hw, o: 1, e: 0, p: pointIn(wrap, e) };
  const ov = document.createElement('canvas'); ov.className = 'dl dheal'; ov.width = W; ov.height = Hh; wrap.appendChild(ov);
  const ox = ov.getContext('2d');
  const live = () => { ox.save(); ox.clearRect(0, 0, W, Hh); strokePath(ox, s, W, Hh); ox.restore(); };
  live();
  const move = ev => { const q = pointIn(wrap, ev), n = s.p.length; if (Math.abs(q[0] - s.p[n - 2]) + Math.abs(q[1] - s.p[n - 1]) < 6) return; s.p.push(q[0], q[1]); live(); cursor(ev, wrap, 'heal'); };
  const up = async () => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', up);
    if (s.p.length < 2) { ov.remove(); return; }
    healing++; ov.classList.add('busy'); const pend = { pg, ov }; healPending.push(pend);
    healQ = healQ.then(async () => {
      // 차례가 왔을 때 그 쪽에 떠 있는 그림을 쓴다 (그사이 '대사 자동 지우기' 그림으로 바뀌었을 수 있다)
      const mw = mounted?.pg === pg && mounted.wrap.isConnected ? mounted.wrap : null, now = mw ? mw.querySelector('canvas:not(.dl)') : null;   // 넘겼다 돌아왔어도 지금 그 쪽 화면
      const b = now && now.width === W && now.height === Hh ? now : base;
      try { await healStroke(pg, b, s, b === now); }
      catch (err) { if (!/stopped/.test(err?.message)) H.api().toast(L('지우지 못했습니다: ', 'Could not erase: ') + esc(err.message || err), 'err', 6000); }
      finally { healPending.splice(healPending.indexOf(pend), 1); ov.remove(); ov.width = ov.height = 0; if (!--healing) H.progress(null); }
    });
  };
  addEventListener('pointermove', move); addEventListener('pointerup', up);
}
async function healStroke(pg, base, s, live = true){
  const urls = await H.healUrls(); if (!urls) return;
  H.progress(healing > 1 ? L('AI 지우개로 지우는 중… (', 'AI eraser working… (') + healing + L('곳 남음)', ' left)') : L('AI 지우개로 지우는 중…', 'AI eraser working…'));
  const W = base.width, Hh = base.height, lw = Math.max(1, s.w * W / 10000), xs = [], ys = [];
  for (let i = 0; i < s.p.length; i += 2) { xs.push(s.p[i] * W / 10000); ys.push(s.p[i + 1] * Hh / 10000); }
  const m = lw / 2 + 3;
  const bx0 = Math.max(0, Math.floor(Math.min(...xs) - m)), by0 = Math.max(0, Math.floor(Math.min(...ys) - m));
  const bx1 = Math.min(W, Math.ceil(Math.max(...xs) + m)), by1 = Math.min(Hh, Math.ceil(Math.max(...ys) + m));
  if (bx1 - bx0 < 2 || by1 - by0 < 2) return;
  // 둘레를 넉넉히 넣은 정사각형 (모델이 주변 그림을 보고 메우도록)
  let S = Math.round(Math.max(bx1 - bx0, by1 - by0) * 1.8 + 48); S = Math.min(S, Math.max(W, Hh));
  const cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;
  const sx = Math.round(Math.min(Math.max(0, cx - S / 2), Math.max(0, W - S))), sy = Math.round(Math.min(Math.max(0, cy - S / 2), Math.max(0, Hh - S)));
  const sw = Math.min(S, W - sx), sh = Math.min(S, Hh - sy);
  const crop = document.createElement('canvas'); crop.width = sw; crop.height = sh;
  const cx2 = crop.getContext('2d'); cx2.drawImage(base, sx, sy, sw, sh, 0, 0, sw, sh);
  if (live && mounted?.patch) cx2.drawImage(mounted.patch, sx, sy, sw, sh, 0, 0, sw, sh);      // 앞서 지운 곳도 반영
  else if (!live) { const hc = await healCanvas(pg, W, Hh); cx2.drawImage(hc, sx, sy, sw, sh, 0, 0, sw, sh); hc.width = hc.height = 0; }
  const maskAt = (w, h, ox, oy, grow) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.translate(-ox, -oy); strokePath(x, { ...s, c: '#fff', w: s.w + grow }, W, Hh); return c; };
  const mask = maskAt(sw, sh, sx, sy, 8);           // 칠한 곳보다 살짝 넓게 메운다
  const r = await NS.Manga.inpaint(crop, mask, urls);
  // 칠한 곳만 남긴 조각 (가장자리는 부드럽게)
  const pw = bx1 - bx0, ph = by1 - by0, pc = document.createElement('canvas'); pc.width = pw; pc.height = ph;
  const px = pc.getContext('2d'); px.drawImage(r.bitmap, bx0 - sx, by0 - sy, pw, ph, 0, 0, pw, ph); r.bitmap.close?.();
  px.globalCompositeOperation = 'destination-in'; px.filter = 'blur(1px)'; px.drawImage(maskAt(pw, ph, bx0, by0, 6), 0, 0);
  crop.width = crop.height = 0;
  // 지금까지 지운 곳 + 이번 조각을 한 장으로 합쳐 저장 (조각을 따로 쌓지 않는다)
  const merged = await healCanvas(pg, W, Hh); merged.getContext('2d').drawImage(pc, bx0, by0); pc.width = pc.height = 0;
  const stored = await storeHeal(pg, merged); merged.width = merged.height = 0;
  await loadImg(healSrc(stored, pg));
  change(pg, L('AI 지우개', 'AI eraser'), d => { delete d.ps; delete d.hd; delete d.hf; Object.assign(d, stored); });
}
// 스포이드: 그 자리의 색(원본 그림 + 보이는 그림 레이어)을 펜 색으로
function pick(e, wrap){
  const r = wrap.getBoundingClientRect(), base = wrap.querySelector('canvas:not(.dl)'); if (!base) return;
  const px = Math.floor((e.clientX - r.left) / r.width * base.width), py = Math.floor((e.clientY - r.top) / r.height * base.height);
  const one = document.createElement('canvas'); one.width = one.height = 1;
  const x = one.getContext('2d', { willReadFrequently: true });
  x.drawImage(base, px, py, 1, 1, 0, 0, 1, 1);
  if (mounted?.patch) x.drawImage(mounted.patch, px, py, 1, 1, 0, 0, 1, 1);
  for (const l of layersOf(H.page())) { if (l.t || l.v === 0) continue; const c = mounted?.canvases.get(l.id); if (c) { x.globalAlpha = l.o ?? 1; x.drawImage(c, px, py, 1, 1, 0, 0, 1, 1); } }
  const [R, G, B] = x.getImageData(0, 0, 1, 1).data;
  const hex = '#' + [R, G, B].map(v => v.toString(16).padStart(2, '0')).join('');
  useColor(hex); renderBar();
  H.api().toast(L('색을 골랐습니다: ', 'Picked ') + hex, '', 1400);
  if (H.tool() === 'pick') H.setTool(H.prevTool() || 'pen');
}
// 붓 크기 동그라미
let ring = null;
function cursor(e, wrap, tool){
  if (!ring) { ring = document.createElement('div'); ring.className = 'dp-ring'; }
  if (!wrap || !(tool === 'pen' || tool === 'erase' || tool === 'heal')) { ring.remove(); return; }
  if (ring.parentNode !== wrap) wrap.appendChild(ring);
  const r = wrap.getBoundingClientRect(), p = pen(), d = Math.max(3, (tool === 'erase' ? p.ew : tool === 'heal' ? p.hw : p.w) * r.width / 10000);
  Object.assign(ring.style, { width: d + 'px', height: d + 'px', left: (e.clientX - r.left - d / 2) + 'px', top: (e.clientY - r.top - d / 2) + 'px' });
}
const hideCursor = () => ring?.remove();

// ---------- 펜 막대 ----------
let bar = null;
function attachBar(host){
  bar = host; bar.className = 'dp-bar';
  bar.addEventListener('input', e => {
    const p = pen(), k = e.target.dataset.pb;
    if (k === 'w') { if (H.tool() === 'erase') p.ew = +e.target.value; else if (H.tool() === 'heal') p.hw = +e.target.value; else p.w = +e.target.value; $('[data-pv="w"]', bar).textContent = sizeLabel(); }
    if (k === 'o') { p.o = e.target.value / 100; $('[data-pv="o"]', bar).textContent = e.target.value + '%'; }
    if (k === 'c') { p.c = e.target.value; }
  });
  bar.addEventListener('change', e => { const k = e.target.dataset.pb; if (k === 'c') { useColor(e.target.value); renderBar(); } else savePen(); });
  bar.addEventListener('click', e => { const s = e.target.closest('[data-sw]'); if (s) { useColor(s.dataset.sw); renderBar(); } });
}
const sizeLabel = () => { const p = pen(), w = H.tool() === 'erase' ? p.ew : H.tool() === 'heal' ? p.hw : p.w, c = mounted?.base; return c ? Math.max(1, Math.round(w * c.width / 10000)) + 'px' : (w / 10).toFixed(1) + '‰'; };
function renderBar(){
  if (!bar) return;
  const t = H.tool(), p = pen();
  bar.hidden = !(t === 'pen' || t === 'erase' || t === 'pick' || t === 'heal') || !H.visible();
  if (bar.hidden) return;
  if (t === 'heal') {
    bar.innerHTML = `<b>${L('AI 지우개', 'AI eraser')}</b>
      <label>${L('굵기', 'Size')} <input type="range" min="10" max="1500" data-pb="w" value="${p.hw}"><span data-pv="w">${sizeLabel()}</span></label>
      <span class="dp-hint">${L('지울 곳을 칠하고 손을 떼면 둘레 그림으로 메웁니다 (만화로 학습한 LaMa). [ ] 굵기 · Ctrl+Z 되돌리기', 'Paint over what to remove and release: it is filled from the surrounding art. [ ] size · Ctrl+Z undo')}</span>`;
    return;
  }
  const er = t === 'erase';
  bar.innerHTML = `<b>${t === 'pen' ? L('펜', 'Pen') : er ? L('지우개', 'Eraser') : L('스포이드 — 쪽을 누르면 그 색을 펜 색으로', 'Eyedropper — click the page to pick a colour')}</b>
    ${er ? '' : `<label>${L('색', 'Colour')} <input type="color" data-pb="c" value="${p.c}"></label>
    <span class="dp-sw">${p.recent.map(c => `<button data-sw="${c}" style="background:${c}" title="${c}"${c === p.c ? ' class="on"' : ''}></button>`).join('')}</span>`}
    ${t === 'pick' ? '' : `<label>${L('굵기', 'Size')} <input type="range" min="2" max="600" data-pb="w" value="${er ? p.ew : p.w}"><span data-pv="w">${sizeLabel()}</span></label>`}
    ${er || t === 'pick' ? '' : `<label>${L('불투명도', 'Opacity')} <input type="range" min="5" max="100" step="5" data-pb="o" value="${Math.round(p.o * 100)}"><span data-pv="o">${Math.round(p.o * 100)}%</span></label>`}
    <span class="dp-hint">${L('[ ] 굵기 · Alt+누르기 스포이드 · 가운데 버튼으로 끌어 보기', '[ ] size · Alt+click eyedropper · middle-drag to pan')}</span>`;
}
function bumpSize(d){
  const p = pen(), k = H.tool() === 'erase' ? 'ew' : H.tool() === 'heal' ? 'hw' : 'w';
  p[k] = Math.max(2, Math.min(k === 'hw' ? 1500 : 600, Math.round(p[k] * (d > 0 ? 1.2 : 1 / 1.2))));
  savePen(); renderBar();
}

// ---------- 내보내기: 원본(지운 그림) + 레이어 + 글자 → PNG ----------
// 글자는 뷰어와 똑같이 배치한 화면 밖 상자에서 글자마다 자리·글꼴·테두리를 읽어(textOps) 캔버스에 직접 그린다
// (SVG로 그리면 캔버스를 PNG로 꺼낼 수 없게 되기 때문)
// 칸 하나의 글자: ref(기준 사각형) 기준 자리·글꼴·테두리
function boxOps(o, ref){
  const px = v => parseFloat(v) || 0, hr = ref || o.getBoundingClientRect();
  const r = o.getBoundingClientRect(), co = getComputedStyle(o);
  const g = { x: r.left - hr.left, y: r.top - hr.top, w: r.width, h: r.height, bg: co.backgroundColor, rad: px(co.borderTopLeftRadius), v: co.writingMode.startsWith('vertical'), glyphs: [], alpha: parseFloat(co.getPropertyValue('--ta')) || 1 };
  const t1 = o.querySelector('.t1') || o, t2 = o.querySelector('.t2'), c1 = getComputedStyle(t1), c2 = t2 && getComputedStyle(t2);
  g.font = `${c1.fontStyle} ${c1.fontWeight} ${c1.fontSize} ${c1.fontFamily}`;
  g.fill = c1.color;
  g.s1 = [px(c1.webkitTextStrokeWidth), c1.webkitTextStrokeColor];
  g.s2 = c2 && c2.visibility !== 'hidden' ? [px(c2.webkitTextStrokeWidth), c2.webkitTextStrokeColor] : null;
  const walk = document.createTreeWalker(t1, NodeFilter.SHOW_TEXT), rg = document.createRange();
  while (walk.nextNode()) {
    const n = walk.currentNode, t = n.nodeValue; let i = 0;
    // 부분 꾸미기(글자마다 다른 글꼴·크기·색)도 그대로: 글자를 감싼 요소의 계산된 모양을 읽는다
    const cp = getComputedStyle(n.parentElement), font = `${cp.fontStyle} ${cp.fontWeight} ${cp.fontSize} ${cp.fontFamily}`, fill = cp.color;
    for (const ch of t) {
      const len = ch.length;
      if (ch.trim()) {
        rg.setStart(n, i); rg.setEnd(n, i + len);
        const q = [...rg.getClientRects()].find(q => q.width > 0 && q.height > 0);
        if (q) g.glyphs.push({ ch, x: q.left - hr.left, y: q.top - hr.top, w: q.width, h: q.height, font, fill });
      }
      i += len;
    }
  }
  return g;
}
function textOps(host){
  const hr = host.getBoundingClientRect(), groups = [];
  for (const o of host.querySelectorAll('.sv-ov')) {
    const wr = o.querySelector(':scope > .sv-efw'), c = wr?.querySelector('canvas.sv-efc');
    if (wr && c && wr._geo) {                     // 글자 효과(뒤틀기·지우기·잔상…)를 입힌 칸: 그 그림을 그대로 얹는다
      const r = o.getBoundingClientRect(), co = getComputedStyle(o), G = wr._geo;
      groups.push({ x: r.left - hr.left, y: r.top - hr.top, w: r.width, h: r.height, bg: co.backgroundColor, rad: parseFloat(co.borderTopLeftRadius) || 0, glyphs: [], s1: [0], s2: null, alpha: parseFloat(co.getPropertyValue('--ta')) || 1,
        img: { c, x: r.left - hr.left - G.M, y: r.top - hr.top - G.M, w: G.W + 2 * G.M, h: G.H + 2 * G.M, org: G.org, tt: G.tt, rot: G.rot } });
      continue;
    }
    groups.push(boxOps(o, hr));
  }
  return groups;
}
function paintText(x, groups){
  for (const g of groups) {
    x.save();                                   // 글자는 칸 밖으로 나가도 자르지 않는다 (칸은 뷰어에서 글자에 맞춰 넓혀 둔다)
    if (g.bg && !/rgba\(0, 0, 0, 0\)|transparent/.test(g.bg)) { x.fillStyle = g.bg; x.beginPath(); x.roundRect ? x.roundRect(g.x, g.y, g.w, g.h, g.rad) : x.rect(g.x, g.y, g.w, g.h); x.fill(); }
    x.globalAlpha = g.alpha ?? 1;               // 글자 불투명도
    if (g.img) {                                // 효과 그림: 중심점 기준으로 돌려서
      const m = g.img; x.translate(m.x + m.org[0] + m.tt[0], m.y + m.org[1] + m.tt[1]); x.rotate(m.rot * Math.PI / 180);
      x.drawImage(m.c, -m.org[0], -m.org[1], m.w, m.h); x.restore(); continue;
    }
    x.lineJoin = 'round'; x.miterLimit = 2;
    const met = {}, metric = f => met[f] || (x.font = f, met[f] = (m => [m.fontBoundingBoxAscent, m.fontBoundingBoxDescent])(x.measureText('가Ag')));
    const passes = [];
    if (g.s2 && g.s2[0] > 0) passes.push(['s', g.s2]);
    if (g.s1[0] > 0) passes.push(['s', g.s1]);
    passes.push(['f']);
    for (const [kind, st] of passes) {
      if (kind === 's') { x.lineWidth = st[0]; x.strokeStyle = st[1]; }
      for (const q of g.glyphs) {
        const upright = !g.v || q.ch.codePointAt(0) >= 0x1100, f = q.font || g.font, [asc, desc] = metric(f);
        x.save(); x.font = f; if (kind !== 's') x.fillStyle = q.fill || g.fill;
        if (q.jx || q.jy || q.jr || q.js) {      // 흔들림 효과: 글자마다 조금씩 어긋나고 기울게
          const cx = q.x + q.w / 2, cy = q.y + q.h / 2, k = q.js || 1;
          x.translate(cx + (q.jx || 0), cy + (q.jy || 0)); x.rotate(q.jr || 0); x.scale(k, k); x.translate(-cx, -cy);
        }
        if (g.v) {                      // 세로쓰기: 칸 가운데에. 한글·한자는 세우고, 로마자 등은 눕힌다
          x.translate(q.x + q.w / 2, q.y + q.h / 2); if (!upright) x.rotate(Math.PI / 2);
          x.textAlign = 'center'; x.textBaseline = 'middle';
          kind === 's' ? x.strokeText(q.ch, 0, 0) : x.fillText(q.ch, 0, 0);
        } else {
          const by = q.y + (q.h - (asc + desc)) / 2 + asc;
          x.textAlign = 'left'; x.textBaseline = 'alphabetic';
          kind === 's' ? x.strokeText(q.ch, q.x, by) : x.fillText(q.ch, q.x, by);
        }
        x.restore();
      }
    }
    x.restore();
  }
}
// 한 쪽을 완성 그림(캔버스)으로
async function compose(pg){
  const { base, text } = await H.exportParts(pg);       // 뷰어: 원본/지운 그림, 그 크기로 배치한 글자(textOps)
  NS.Draw._lastText = text;
  const W = base.width, Hh = base.height;
  const out = document.createElement('canvas'); out.width = W; out.height = Hh;
  const x = out.getContext('2d');
  x.drawImage(base, 0, 0, W, Hh);
  const ps = patchesOf(pg);
  if (ps.length) { await Promise.all(ps.map(q => loadImg(q.src))); const c = document.createElement('canvas'); c.width = W; c.height = Hh; paintPatches(c, ps); x.drawImage(c, 0, 0); c.width = c.height = 0; }
  for (const l of layersOf(pg)) {
    if (l.v === 0) continue;
    if (l.t) { if (text) paintText(x, text); continue; }
    const c = document.createElement('canvas'); c.width = W; c.height = Hh; paintLayer(c, l);
    x.globalAlpha = l.o ?? 1; x.drawImage(c, 0, 0); x.globalAlpha = 1; c.width = c.height = 0;
  }
  return out;
}
// 한 화 전체를 파일 하나로: ZIP(쪽마다 PNG) 또는 PDF(쪽마다 JPEG)
async function exportBundle(list, kind){
  const api = H.api(), N = api.Native, title = (H.proj().title || 'episode').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 80);
  if (!N) return api.toast(L('내보내기는 설치한 앱에서만 됩니다.', 'Export is available in the desktop app.'));
  if (!NS.Lib) return;
  let done = 0; const items = [];
  const tick = () => H.progress(L(`${kind.toUpperCase()} 만드는 중… ${done} / ${list.length}쪽`, `Building ${kind.toUpperCase()}… ${done} / ${list.length}`));
  tick();
  try {
    for (const pg of list) {
      const c = await compose(pg);
      if (kind === 'zip') items.push({ name: `${String(done + 1).padStart(3, '0')}.png`, data: new Uint8Array(await (await pngOf(c)).arrayBuffer()) });
      else items.push({ w: c.width, h: c.height, jpeg: new Uint8Array(await (await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('JPEG')), 'image/jpeg', 0.92))).arrayBuffer()) });
      c.width = c.height = 0; done++; tick();
    }
    H.progress(L('파일로 묶는 중…', 'Packing…'));
    const data = kind === 'zip' ? NS.Lib.zip(items) : NS.Lib.pdf(items);
    H.progress();
    const r = await N.saveFile({ suggestedName: `${title}.${kind}`, kind, data: data.buffer });
    if (r) api.toast(L(`${done}쪽을 ${kind === 'zip' ? 'ZIP으' : 'PDF'}로 저장했습니다.`, `Saved ${done} page(s) as ${kind.toUpperCase()}.`), 'ok', 4000);
  } catch (e) { api.toast(L('내보내지 못했습니다: ', 'Export failed: ') + esc(e.message), 'err', 6000); }
  finally { H.progress(); }
}
const pngOf = c => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('PNG')), 'image/png'));
async function exportPages(list, toFolder){
  const api = H.api(), N = api.Native, title = (H.proj().title || 'page').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 60);
  const name = pg => `${title}_${String(pg).padStart(3, '0')}.png`;
  if (!N) return api.toast(L('내보내기는 설치한 앱에서만 됩니다.', 'Export is available in the desktop app.'));
  if (toFolder && !(await N.exportDir())) return;
  let done = 0;
  const tick = () => H.progress(L(`쪽 그림 만드는 중… ${done} / ${list.length}`, `Exporting… ${done} / ${list.length}`));
  tick();
  try {
    for (const pg of list) {
      const c = await compose(pg), data = await (await pngOf(c)).arrayBuffer(); c.width = c.height = 0;
      if (toFolder) await N.exportWrite(name(pg), data);
      else { const r = await N.saveFile({ suggestedName: name(pg), kind: 'png', data }); if (!r) return; }
      done++; tick();
    }
    api.toast(L(`${done}쪽을 PNG로 저장했습니다.`, `Saved ${done} page(s) as PNG.`), 'ok', 4000);
  } catch (e) { api.toast(L('내보내지 못했습니다: ', 'Export failed: ') + esc(e.message), 'err', 6000); }
  finally { H.progress(null); }
}

const css = `
#scanView .sv-page canvas.dl{position:absolute;inset:0;pointer-events:none}
#scanView .sv-page .sv-layer{z-index:50}
#scanView .dp-ring{position:absolute;z-index:90;border:1px solid #fff;outline:1px solid rgba(0,0,0,.6);border-radius:50%;pointer-events:none}
#scanView.tool-pen .sv-page:not(.orig),#scanView.tool-erase .sv-page:not(.orig),#scanView.tool-heal .sv-page:not(.orig){cursor:none}
#scanView .sv-page canvas.dheal{z-index:80;opacity:.45}#scanView .sv-page canvas.dheal.busy{animation:dpPulse 1s ease-in-out infinite}
@keyframes dpPulse{50%{opacity:.2}}
.dp-heal{color:var(--ink2)}
#scanView.tool-pick .sv-page:not(.orig){cursor:crosshair}
#scanView.tool-pen .sv-layer,#scanView.tool-erase .sv-layer,#scanView.tool-pick .sv-layer,#scanView.tool-heal .sv-layer{pointer-events:none}
.dp{flex:none;border-bottom:1px solid var(--line);font-size:12.5px;max-height:42%;display:flex;flex-direction:column}
.dp[hidden]{display:none}
.dp-h{display:flex;align-items:center;gap:4px;padding:6px 10px;flex:none}
.dp-h button{height:24px;min-width:24px;border-radius:6px;color:var(--ink2);padding:0 6px}
.dp-h button:hover{background:var(--hover);color:var(--ink)}
.dp-tog{font-weight:700}
.dp-grow{flex:1}
.dp-op{display:inline-flex;align-items:center;gap:4px;color:var(--ink3)}
.dp-op input{width:80px;accent-color:var(--accent)}
.dp-list{overflow:auto;padding:0 6px 6px}
.dp-list{position:relative}
.dp-row.dp-drag{opacity:.45}
.dp-mark{position:absolute;left:6px;right:6px;height:2px;background:var(--accent);border-radius:1px;pointer-events:none;z-index:2}
body.dp-dragging,body.dp-dragging *{cursor:grabbing!important}
.dp-row{display:flex;align-items:center;gap:4px;height:28px;padding:0 4px;border-radius:6px;cursor:pointer}
.dp-row:hover{background:var(--hover)}
.dp-row.on{background:color-mix(in srgb,var(--accent) 18%,transparent)}
.dp-row button{width:22px;height:22px;border-radius:5px;color:var(--ink3);font-size:11px;flex:none}
.dp-row button:hover:not(:disabled){background:var(--card);color:var(--ink)}
.dp-row button:disabled{opacity:.3}
.dp-eye{font-size:13px!important}
.dp-eye.off{color:var(--ink3);opacity:.6}
.dp-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dp-name small{color:var(--ink3)}
.dp-sub{padding-left:22px;height:24px;font-size:12px;color:var(--ink2)}
.dp-base{cursor:default;color:var(--ink3)}
.dp-base:hover{background:none}
.dp-ren{flex:1;min-width:0;height:22px;border:1px solid var(--accent);border-radius:5px;background:var(--card);color:var(--ink);font:inherit;padding:0 6px}
.dp-bar{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:6px 12px;border-bottom:1px solid var(--line);background:var(--panel);font-size:12.5px;color:var(--ink2);flex:none}
.dp-bar[hidden]{display:none}
.dp-bar label{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.dp-bar input[type=range]{width:120px;accent-color:var(--accent)}
.dp-bar input[type=color]{width:34px;height:26px;border:1px solid var(--line);border-radius:6px;background:var(--card);padding:1px}
.dp-sw{display:inline-flex;gap:4px}
.dp-sw button{width:20px;height:20px;border-radius:50%;border:1px solid rgba(128,128,128,.5)}
.dp-sw button.on{outline:2px solid var(--accent);outline-offset:1px}
.dp-hint{color:var(--ink3);font-size:11.5px;margin-left:auto}`;
document.head.appendChild(Object.assign(document.createElement('style'), { textContent: css }));

NS.Draw = {
  attach(h){ H = h; },
  attachPanel, attachBar, mount, refresh, renderPanel, renderBar, syncCanvases,
  down, cursor, hideCursor, bumpSize, layersOf, textVisible, exportPages, exportBundle, compose, textOps, boxOps, paintText,
  hasLayers: pg => layersOf(pg).some(l => !l.t),
};
})();
