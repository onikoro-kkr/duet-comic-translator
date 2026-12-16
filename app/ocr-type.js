/* =====================================================================
   Duet 만화 번역 — 글자 꾸미기 (식자)
   ---------------------------------------------------------------------
   ocr.js 가 불러오고, ocr-viewer.js 가 쓴다.
   - 글자 설정: 글꼴 · 크기(0 = 칸에 맞춤) · 굵게 · 세로쓰기 · 글자색 · 외곽선 색/두께
   - 지금 글자 설정(typeCur): 마지막으로 쓴 설정. 껐다 켜도, 업데이트해도 그대로(설정 파일에 저장)
     새로 얹는 번역 칸은 이 설정으로 시작하고, 바꾸기 전까지 계속 이어서 쓴다
   - 기본 글자 설정(typeDef): 설정 창에서 정한다. ‘기본값으로’ 누르면 이것으로 돌아간다
   - 단축키 묶음(typePresets): Alt+1~9 로 바로 쓰는 글자 설정 (글꼴 + 색 등 통째로)
   - 글꼴 고르기: 이 PC에 설치된 글꼴. 즐겨찾기는 맨 위, 스팀처럼 사용자가 만든 묶음(대사용·효과음용 등)
   ===================================================================== */
(() => {
'use strict';
const NS = window.DuetOCR; if (!NS) return;
const api = () => NS._api();
const L = (ko, en) => (api()?.UI_LANG || 'ko') === 'ko' ? ko : en;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s, el = document) => el.querySelector(s);

// ---------- 글자 설정 ----------
// c 글자색 · o 외곽선 색 · ow 외곽선 두께 · o2/ow2 그 바깥의 얇은 테두리(흰 테두리를 배경과 뚜렷하게 가르는 선)
const DEF = { f: '', z: 0, c: '#111111', o: '#ffffff', ow: 3, o2: '#111111', ow2: 1, b: 1, v: 0 };
const KEYS = Object.keys(DEF);
const clean = st => { const o = {}; for (const k of KEYS) o[k] = st?.[k] ?? DEF[k]; o.z = Math.max(0, Math.min(400, +o.z || 0)); o.ow = Math.max(0, Math.min(12, +o.ow || 0)); o.ow2 = Math.max(0, Math.min(6, +o.ow2 || 0)); o.b = o.b ? 1 : 0; o.v = o.v ? 1 : 0; return o; };
const set = () => api().settings;
const saveSettings = () => api().saveSettings?.();
const def = () => clean({ ...DEF, ...(set().typeDef || {}) });
const cur = () => clean({ ...def(), ...(set().typeCur || {}) });
function setCur(st){ set().typeCur = clean(st); saveSettings(); }
function setDef(st){ set().typeDef = clean(st); set().typeCur = clean(st); saveSettings(); NS.Viewer?.refreshType?.(); }
const styleOf = seg => clean({ ...def(), ...(seg?.fx || {}) });
const same = (a, b) => KEYS.every(k => a[k] === b[k]);
// 글꼴 이름 → CSS (없는 글꼴이면 앱 글꼴로)
const family = f => f ? `"${String(f).replace(/["\\]/g, '')}", var(--sans, system-ui), sans-serif` : 'var(--sans, system-ui), sans-serif';
// 쪽 폭(px)에 맞춘 실제 크기. 크기·두께는 쪽 폭의 1/1000 단위라 확대해도 같은 모양
// 글자는 두 겹으로 그린다: 아래 겹(.t2) = 바깥 테두리, 위 겹(.t1) = 글자 + 외곽선
const textHTML = t => `<span class="tp-txt"><span class="t2">${esc(t)}</span><span class="t1">${esc(t)}</span></span>`;
function applyCss(o, st, pageW){
  o.style.fontFamily = family(st.f);
  o.style.fontWeight = st.b ? '700' : '400';
  o.style.writingMode = st.v ? 'vertical-rl' : '';
  o.style.textShadow = 'none';
  if (st.z) o.style.fontSize = (st.z * pageW / 1000).toFixed(2) + 'px';
  const k = 2 * pageW / 1000;
  const w1 = st.ow ? Math.max(0.5, st.ow * k) : 0, w2 = st.ow2 ? w1 + Math.max(0.8, st.ow2 * k) : 0;
  const t1 = o.querySelector('.t1'), t2 = o.querySelector('.t2');
  const paint = (e, fill, w, col) => { if (!e) return; e.style.color = fill; e.style.webkitTextStroke = w ? `${w.toFixed(2)}px ${col}` : ''; e.style.paintOrder = 'stroke fill'; };
  if (t1) { paint(t1, st.c, w1, st.o); paint(t2, st.ow2 ? st.o2 : 'transparent', w2, st.o2); t2.style.visibility = st.ow2 ? '' : 'hidden'; }
  else paint(o, st.c, w1, st.o);
}

// ---------- 이 PC의 글꼴 ----------
const FALLBACK = ['Malgun Gothic', '맑은 고딕', 'Gulim', 'Dotum', 'Batang', 'Gungsuh', 'NanumGothic', 'NanumMyeongjo', 'NanumBarunGothic', 'Noto Sans KR', 'Noto Serif KR', 'Arial', 'Arial Black', 'Comic Sans MS', 'Impact', 'Segoe UI', 'Times New Roman', 'Verdana', 'Georgia', 'Tahoma', 'Yu Gothic', 'Meiryo', 'MS Gothic'];
const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
let fontsP = null;
function fonts(){
  return fontsP ||= (async () => {
    let fams = [];
    try { if (window.queryLocalFonts) fams = (await window.queryLocalFonts()).map(f => f.family); } catch {}
    if (!fams.length && api().Native?.listFonts) { try { fams = await api().Native.listFonts(); } catch {} }
    if (!fams.length) fams = FALLBACK.slice();
    return [...new Set(fams.filter(Boolean))].sort(coll.compare);
  })();
}
const favs = () => set().fontFav || [];
const groups = () => set().fontGroups || [];
function toggleFav(f){ const a = favs(); set().fontFav = a.includes(f) ? a.filter(x => x !== f) : [...a, f]; saveSettings(); }
function toggleIn(gi, f){ const g = groups()[gi]; if (!g) return; g.fonts = g.fonts.includes(f) ? g.fonts.filter(x => x !== f) : [...g.fonts, f]; set().fontGroups = groups(); saveSettings(); }
async function newGroup(f){
  const name = await api().promptBox?.(L('새 글꼴 묶음 이름 (예: 대사용, 효과음용)', 'New font group name (e.g. Dialogue, SFX)'), '');
  if (!name) return -1;
  set().fontGroups = [...groups(), { name, fonts: f ? [f] : [] }]; saveSettings();
  return groups().length - 1;
}

const css = `
.tp-txt{display:grid}.tp-txt>span{grid-area:1/1}
.tp-pop{position:fixed;z-index:1000;width:340px;max-height:min(520px,80vh);display:flex;flex-direction:column;background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,.28);font-size:13.5px;overflow:hidden}
.tp-pop .tp-q{flex:none;margin:10px 10px 6px;height:32px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);padding:0 10px;font:inherit}
.tp-pop .tp-tabs{display:flex;gap:4px;padding:0 10px 8px;overflow-x:auto;flex:none;border-bottom:1px solid var(--line)}
.tp-pop .tp-tabs button{flex:none;height:26px;padding:0 10px;border-radius:13px;background:var(--hover);color:var(--ink2);font-size:12px;white-space:nowrap}
.tp-pop .tp-tabs button.on{background:var(--accent);color:#fff}
.tp-pop .tp-list{flex:1;min-height:0;overflow:auto;padding:4px 0 8px}
.tp-pop .tp-h{padding:8px 12px 4px;font-size:11px;font-weight:700;color:var(--ink3);letter-spacing:.04em}
.tp-pop .tp-row{display:flex;align-items:center;gap:6px;padding:0 8px 0 6px;height:34px;cursor:pointer;content-visibility:auto;contain-intrinsic-size:auto 34px}
.tp-pop .tp-row:hover,.tp-pop .tp-row.hi{background:var(--hover)}
.tp-pop .tp-row.on .tp-name{color:var(--accent)}
.tp-pop .tp-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:16px}
.tp-pop .tp-star,.tp-pop .tp-more{flex:none;width:26px;height:26px;border-radius:6px;color:var(--ink3);font-size:15px;line-height:1}
.tp-pop .tp-star.on{color:#e9a400}
.tp-pop .tp-star:hover,.tp-pop .tp-more:hover{background:var(--card);color:var(--ink)}
.tp-pop .tp-empty{padding:24px 12px;text-align:center;color:var(--ink3);line-height:1.7}
.tp-menu{position:fixed;z-index:1001;min-width:180px;background:var(--panel);border:1px solid var(--line);border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.25);padding:4px;font-size:13px}
.tp-menu button{display:flex;align-items:center;gap:8px;width:100%;text-align:left;padding:7px 10px;border-radius:6px;color:var(--ink)}
.tp-menu button:hover{background:var(--hover)}
.tp-menu .ck{width:14px;color:var(--accent)}
.tp-menu hr{border:0;border-top:1px solid var(--line);margin:4px 0}
.tp-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 12px;border-bottom:1px solid var(--line);background:var(--panel);font-size:12.5px;color:var(--ink2);flex:none}
.tp-bar label{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
.tp-bar .tp-font{max-width:200px;height:30px;padding:0 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tp-bar input[type=number]{width:54px;height:28px;border:1px solid var(--line);border-radius:7px;background:var(--card);color:var(--ink);text-align:center;font:inherit}
.tp-bar input[type=color]{width:30px;height:26px;padding:0;border:1px solid var(--line);border-radius:6px;background:none;cursor:pointer}
.tp-bar input[type=range]{width:70px}
.tp-bar .tp-t{height:28px;min-width:28px;padding:0 8px;border-radius:7px;border:1px solid var(--line);background:var(--card);color:var(--ink);font-weight:700}
.tp-bar .tp-t.on{background:var(--accent);border-color:var(--accent);color:#fff}
.tp-bar .tp-sep{width:1px;height:20px;background:var(--line);margin:0 4px}
.tp-bar .tp-who{color:var(--ink3);min-width:90px}
.tp-bar .tp-chip{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 10px 0 6px;border-radius:14px;border:1px solid var(--line);background:var(--card);color:var(--ink);max-width:150px;white-space:nowrap;overflow:hidden}
.tp-bar .tp-chip b{display:inline-grid;place-items:center;min-width:18px;height:18px;border-radius:9px;background:var(--hover);font-size:10.5px;color:var(--ink2)}
.tp-bar .tp-chip i{font-style:normal;overflow:hidden;text-overflow:ellipsis}
.tp-bar .tp-chip:hover{border-color:var(--accent)}
.tp-bar .tp-add{height:28px;padding:0 10px;border-radius:14px;border:1px dashed var(--line);color:var(--ink3);background:none}
.tp-bar .tp-add:hover{border-color:var(--accent);color:var(--accent)}
.tp-def{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.tp-def .tp-font{min-width:160px;height:32px;padding:0 12px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);font-size:14px}
.tp-def label{display:inline-flex;align-items:center;gap:5px;font-size:13px;color:var(--ink2)}
.tp-def input[type=color]{width:32px;height:28px;padding:0;border:1px solid var(--line);border-radius:6px;background:none}
.tp-def .tp-prev{flex-basis:100%;padding:14px;border-radius:10px;background:repeating-conic-gradient(#e9e9e9 0 25%,#fafafa 0 50%) 0 0/16px 16px;text-align:center;font-size:24px;line-height:1.3}`;
document.head.appendChild(Object.assign(document.createElement('style'), { textContent: css }));

// ---------- 작은 메뉴 ----------
function menu(x, y, items){
  document.querySelector('.tp-menu')?.remove();
  const m = document.createElement('div'); m.className = 'tp-menu';
  m.innerHTML = items.map((it, k) => it === '-' ? '<hr>' : `<button data-k="${k}"><span class="ck">${it.ck ? '✓' : ''}</span>${esc(it.label)}</button>`).join('');
  document.body.appendChild(m);
  m.style.left = Math.max(8, Math.min(x, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = Math.max(8, Math.min(y, innerHeight - m.offsetHeight - 8)) + 'px';
  m.addEventListener('mousedown', e => e.stopPropagation());
  m.onclick = e => { const b = e.target.closest('button'); if (!b) return; m.remove(); items[+b.dataset.k].fn(); };
  setTimeout(() => document.addEventListener('mousedown', function h(){ m.remove(); document.removeEventListener('mousedown', h, true); }, true), 0);
}

// ---------- 글꼴 고르기 ----------
let tab = 'all';
async function pickFont(anchor, current, onPick){
  document.querySelector('.tp-pop')?.remove();
  const p = document.createElement('div'); p.className = 'tp-pop';
  p.innerHTML = `<input class="tp-q" placeholder="${esc(L('글꼴 찾기', 'Search fonts'))}"><div class="tp-tabs"></div><div class="tp-list"><div class="tp-empty">${esc(L('글꼴 목록을 읽는 중…', 'Loading fonts…'))}</div></div>`;
  document.body.appendChild(p);
  const r = anchor.getBoundingClientRect();
  p.style.left = Math.max(8, Math.min(r.left, innerWidth - p.offsetWidth - 8)) + 'px';
  p.style.top = (r.bottom + p.offsetHeight + 8 < innerHeight ? r.bottom + 4 : Math.max(8, r.top - p.offsetHeight - 4)) + 'px';
  const q = $('.tp-q', p), list = $('.tp-list', p), tabs = $('.tp-tabs', p);
  let hi = -1, shown = [];
  const close = () => { p.remove(); document.removeEventListener('mousedown', outside, true); };
  const outside = e => { if (!p.contains(e.target) && !e.target.closest('.tp-menu')) close(); };
  setTimeout(() => document.addEventListener('mousedown', outside, true), 0);
  const all = await fonts();
  if (!document.body.contains(p)) return;
  if (tab !== 'all' && tab !== 'fav' && !groups()[+tab]) tab = 'all';
  const row = f => `<div class="tp-row${f === current ? ' on' : ''}" data-f="${esc(f)}"><button class="tp-star${favs().includes(f) ? ' on' : ''}" title="${esc(L('즐겨찾기 (맨 위에 고정)', 'Favorite (pinned to the top)'))}">${favs().includes(f) ? '★' : '☆'}</button><span class="tp-name" style="font-family:${esc(family(f))}">${esc(f || L('앱 기본 글꼴', 'App default font'))}</span>${f ? `<button class="tp-more" title="${esc(L('묶음에 넣기·빼기', 'Add to / remove from groups'))}">⋯</button>` : ''}</div>`;
  function draw(){
    tabs.innerHTML = `<button data-t="all" class="${tab === 'all' ? 'on' : ''}">${esc(L('전체', 'All'))}</button><button data-t="fav" class="${tab === 'fav' ? 'on' : ''}">★ ${esc(L('즐겨찾기', 'Favorites'))}</button>`
      + groups().map((g, k) => `<button data-t="${k}" class="${tab === String(k) ? 'on' : ''}" title="${esc(L('오른쪽 클릭: 이름 바꾸기·지우기', 'Right-click: rename or delete'))}">${esc(g.name)} <small>${g.fonts.length}</small></button>`).join('')
      + `<button data-t="new" title="${esc(L('스팀 모음집처럼 글꼴 묶음을 만듭니다', 'Make a font group, like a Steam collection'))}">＋ ${esc(L('새 묶음', 'New group'))}</button>`;
    const term = q.value.trim().toLowerCase(), m = f => !term || f.toLowerCase().includes(term);
    let html = '';
    shown = [];
    const sec = (title, arr) => { const a = arr.filter(m); if (!a.length) return; if (title) html += `<div class="tp-h">${esc(title)}</div>`; html += a.map(row).join(''); shown.push(...a); };
    if (tab === 'all') {
      if (!term) sec('', ['']);
      sec(favs().length ? L('★ 즐겨찾기', '★ Favorites') : '', favs());
      sec(favs().length ? L('모든 글꼴', 'All fonts') : '', all.filter(f => !favs().includes(f) || term));
    } else if (tab === 'fav') sec('', favs());
    else sec('', groups()[+tab]?.fonts || []);
    if (!shown.length) html = `<div class="tp-empty">${esc(tab === 'fav' ? L('글꼴 옆 ☆를 누르면 즐겨찾기에 넣어 맨 위에 고정됩니다.', 'Press ☆ next to a font to pin it here.') : tab === 'all' ? L('찾는 글꼴이 없습니다.', 'No matching fonts.') : L('비어 있는 묶음입니다. ‘전체’에서 글꼴 옆 ⋯를 눌러 넣으세요.', 'This group is empty. Use ⋯ next to a font in “All”.'))}</div>`;
    list.innerHTML = html; hi = -1;
  }
  draw();
  q.focus();
  q.oninput = draw;
  tabs.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.t === 'new') { const k = await newGroup(); if (k >= 0) tab = String(k); }
    else tab = b.dataset.t;
    draw();
  };
  tabs.oncontextmenu = e => {
    const b = e.target.closest('button'), k = +b?.dataset.t; if (!b || !/^\d+$/.test(b.dataset.t)) return;
    e.preventDefault();
    menu(e.clientX, e.clientY, [
      { label: L('이름 바꾸기', 'Rename'), fn: async () => { const n = await api().promptBox?.(L('묶음 이름', 'Group name'), groups()[k].name); if (n) { groups()[k].name = n; set().fontGroups = groups(); saveSettings(); draw(); } } },
      { label: L('묶음 지우기 (글꼴은 그대로)', 'Delete group (fonts stay installed)'), fn: () => { set().fontGroups = groups().filter((_, j) => j !== k); saveSettings(); tab = 'all'; draw(); } },
    ]);
  };
  list.onclick = async e => {
    const rw = e.target.closest('.tp-row'); if (!rw) return;
    const f = rw.dataset.f;
    if (e.target.closest('.tp-star')) { toggleFav(f); return draw(); }
    if (e.target.closest('.tp-more')) {
      const b = e.target.closest('.tp-more').getBoundingClientRect();
      return menu(b.right, b.bottom, [
        ...groups().map((g, k) => ({ label: g.name, ck: g.fonts.includes(f), fn: () => { toggleIn(k, f); draw(); } })),
        ...(groups().length ? ['-'] : []),
        { label: L('새 묶음을 만들어 넣기…', 'New group with this font…'), fn: async () => { await newGroup(f); draw(); } },
      ]);
    }
    close(); onPick(f);
  };
  q.onkeydown = e => {
    const rows = [...list.querySelectorAll('.tp-row')];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); hi = Math.max(0, Math.min(rows.length - 1, hi + (e.key === 'ArrowDown' ? 1 : -1))); rows.forEach((x, k) => x.classList.toggle('hi', k === hi)); rows[hi]?.scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'Enter') { e.preventDefault(); const rw = rows[hi >= 0 ? hi : 0]; if (rw) { close(); onPick(rw.dataset.f); } }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  };
}

// ---------- 뷰어의 글자 설정 막대 ----------
// ctx: { get() → { style, n(고른 칸 수) }, apply(patch) }
function bar(host, ctx){
  host.classList.add('tp-bar');
  const render = () => {
    const { style: s, n } = ctx.get();
    const ps = set().typePresets || [];
    host.innerHTML = `
      <span class="tp-who" title="${esc(L('말풍선을 누르면 그 칸의 글자를 바꿉니다. 아무 칸도 고르지 않았으면 앞으로 얹을 번역에 쓸 ‘지금 글자 설정’을 바꿉니다.', 'Click a bubble to style it. With nothing selected, this changes the current style used for new text.'))}">${esc(n ? L('고른 칸', 'Selected') : L('지금 글자 설정', 'Current style'))}</span>
      <button class="tp-font" data-tp="font" style="font-family:${esc(family(s.f))}" title="${esc(L('글꼴 (즐겨찾기·묶음)', 'Font (favorites, groups)'))}">${esc(s.f || L('앱 기본 글꼴', 'App default'))} ▾</button>
      <label title="${esc(L('글자 크기. 0 = 칸에 맞춰 자동', 'Size. 0 = fit the box'))}">${esc(L('크기', 'Size'))} <input type="number" data-tp="z" min="0" max="400" step="1" value="${s.z}" placeholder="${esc(L('자동', 'auto'))}"></label>
      <button class="tp-t${s.b ? ' on' : ''}" data-tp="b" title="${esc(L('굵게', 'Bold'))}">B</button>
      <button class="tp-t${s.v ? ' on' : ''}" data-tp="v" title="${esc(L('세로쓰기', 'Vertical'))}">${esc(L('세로', 'Vert'))}</button>
      <label title="${esc(L('글자색', 'Text color'))}">${esc(L('글자', 'Text'))} <input type="color" data-tp="c" value="${s.c}"></label>
      <label title="${esc(L('외곽선 색과 두께 (0 = 없음)', 'Outline color and width (0 = none)'))}">${esc(L('외곽선', 'Outline'))} <input type="color" data-tp="o" value="${s.o}"><input type="range" data-tp="ow" min="0" max="12" step="0.5" value="${s.ow}"></label>
      <label title="${esc(L('바깥 테두리: 외곽선 밖에 한 겹 더 두르는 얇은 선 (0 = 없음)', 'Outer border: a thin line around the outline (0 = none)'))}">${esc(L('바깥', 'Outer'))} <input type="color" data-tp="o2" value="${s.o2}"><input type="range" data-tp="ow2" min="0" max="6" step="0.5" value="${s.ow2}" style="width:50px"></label>
      <button class="tp-t" data-tp="inv" title="${esc(L('반전: 글자색과 테두리색을 맞바꿉니다 (검은 글자+흰 테두리 ↔ 흰 글자+검은 테두리)', 'Invert: swap text and outline colors'))}">${esc(L('반전', 'Invert'))}</button>
      <button class="tp-t" data-tp="hollow" title="${esc(L('흰 속: 안이 흰색이고 검은 테두리로 두른 글자', 'Hollow: white inside with a dark outline'))}">${esc(L('흰 속', 'Hollow'))}</button>
      <button class="tp-add" data-tp="def" title="${esc(L('설정 창에서 정한 기본 글자 설정으로 (Alt+0)', 'Back to the default style from Settings (Alt+0)'))}">${esc(L('기본값으로', 'Default'))}</button>
      <span class="tp-sep"></span>
      ${ps.map((p, k) => `<button class="tp-chip" data-tp="pre" data-k="${k}" title="${esc(L(`Alt+${k + 1} — 누르면 이 설정을 씁니다. 오른쪽 클릭: 덮어쓰기·이름 바꾸기·지우기`, `Alt+${k + 1} — apply. Right-click: overwrite, rename, delete`))}" style="font-family:${esc(family(p.s.f))}"><b>${k + 1}</b><i style="color:${esc(p.s.c)}">${esc(p.n)}</i></button>`).join('')}
      ${ps.length < 9 ? `<button class="tp-add" data-tp="save" title="${esc(L('지금 글자 설정을 단축키(Alt+숫자)로 저장', 'Save the current style to a shortcut (Alt+number)'))}">＋ ${esc(L('단축키로 저장', 'Save as shortcut'))}</button>` : ''}`;
  };
  host.addEventListener('click', e => {
    const b = e.target.closest('[data-tp]'); if (!b) return;
    const k = b.dataset.tp, s = ctx.get().style;
    if (k === 'font') return pickFont(b, s.f, f => ctx.apply({ f }));
    if (k === 'b' || k === 'v') return ctx.apply({ [k]: s[k] ? 0 : 1 });
    if (k === 'def') return ctx.apply(def(), true);
    if (k === 'inv') return ctx.apply({ c: s.o, o: s.c, o2: s.c, ow: s.ow || 2 });
    if (k === 'hollow') return ctx.apply({ c: '#ffffff', o: '#111111', ow: Math.max(1.5, s.ow || 0), o2: '#ffffff' });
    if (k === 'pre') return applyPreset(+b.dataset.k, ctx);
    if (k === 'save') return savePreset(s, render);
  });
  host.addEventListener('change', e => {
    const k = e.target.dataset.tp; if (!k || e.target.type === 'range') return;
    ctx.apply({ [k]: e.target.type === 'number' ? +e.target.value || 0 : e.target.value });
  });
  // 색·두께는 끄는 동안 바로 보여 주고, 손을 뗄 때 한 번만 되돌리기 기록에 남긴다
  host.addEventListener('input', e => {
    const k = e.target.dataset.tp; if (!k || e.target.type === 'number') return;
    ctx.preview?.({ [k]: e.target.type === 'range' ? +e.target.value : e.target.value });
  });
  host.addEventListener('change', e => { if (e.target.type === 'range') ctx.apply({ [e.target.dataset.tp]: +e.target.value }); });
  host.addEventListener('contextmenu', e => {
    const b = e.target.closest('[data-tp="pre"]'); if (!b) return;
    e.preventDefault();
    const k = +b.dataset.k, ps = set().typePresets || [];
    menu(e.clientX, e.clientY, [
      { label: L('지금 글자 설정으로 덮어쓰기', 'Overwrite with the current style'), fn: () => { ps[k].s = clean(ctx.get().style); set().typePresets = ps; saveSettings(); render(); } },
      { label: L('이름 바꾸기', 'Rename'), fn: async () => { const n = await api().promptBox?.(L('단축키 이름', 'Shortcut name'), ps[k].n); if (n) { ps[k].n = n; set().typePresets = ps; saveSettings(); render(); } } },
      { label: L('왼쪽으로', 'Move left'), fn: () => { if (k > 0) { [ps[k - 1], ps[k]] = [ps[k], ps[k - 1]]; set().typePresets = ps; saveSettings(); render(); } } },
      '-',
      { label: L('지우기', 'Delete'), fn: () => { set().typePresets = ps.filter((_, j) => j !== k); saveSettings(); render(); } },
    ]);
  });
  render();
  return { render };
}
async function savePreset(style, after){
  const ps = set().typePresets || []; if (ps.length >= 9) return;
  const n = await api().promptBox?.(L(`단축키 이름 (Alt+${ps.length + 1}로 바로 씁니다. 예: 대사, 효과음, 속마음)`, `Shortcut name (use it with Alt+${ps.length + 1}. e.g. Dialogue, SFX)`), style.f || L('글자', 'Style'));
  if (!n) return;
  set().typePresets = [...ps, { n, s: clean(style) }]; saveSettings(); after?.();
  api().toast(`${esc(L('저장했습니다', 'Saved'))}: <b>Alt+${ps.length + 1}</b> ${esc(n)}`);
}
function applyPreset(k, ctx){
  const p = (set().typePresets || [])[k];
  if (!p) return false;
  ctx.apply(clean(p.s), true);
  return true;
}

// ---------- 설정 창: 기본 글자 설정 ----------
function defHTML(){
  const s = def();
  return `<div class="tp-def" id="tpDef">
    <button class="tp-font" data-tp="font" style="font-family:${esc(family(s.f))}">${esc(s.f || L('앱 기본 글꼴', 'App default font'))} ▾</button>
    <label>${esc(L('크기', 'Size'))} <input type="number" class="inp" data-tp="z" min="0" max="400" value="${s.z}" style="width:64px;height:30px" title="${esc(L('0 = 칸에 맞춰 자동', '0 = fit the box'))}"></label>
    <label><input type="checkbox" data-tp="b" ${s.b ? 'checked' : ''}> ${esc(L('굵게', 'Bold'))}</label>
    <label>${esc(L('글자색', 'Text'))} <input type="color" data-tp="c" value="${s.c}"></label>
    <label>${esc(L('외곽선', 'Outline'))} <input type="color" data-tp="o" value="${s.o}"> <input type="range" data-tp="ow" min="0" max="12" step="0.5" value="${s.ow}" style="width:80px"></label>
    <label title="${esc(L('외곽선 밖의 얇은 테두리 (0 = 없음)', 'Thin border outside the outline (0 = none)'))}">${esc(L('바깥 테두리', 'Outer border'))} <input type="color" data-tp="o2" value="${s.o2}"> <input type="range" data-tp="ow2" min="0" max="6" step="0.5" value="${s.ow2}" style="width:60px"></label>
    <div class="tp-prev" id="tpPrev">${esc(L('가나다 번역 글자 ABC', 'Translated text Aa'))}</div>
  </div>`;
}
function bindDef(root){
  const box = $('#tpDef', root); if (!box) return;
  const prev = () => { const s = def(), p = $('#tpPrev', box); if (!p.querySelector('.t1')) p.innerHTML = textHTML(p.textContent); applyCss(p, { ...s, z: 0 }, 900); p.style.fontSize = '24px'; const f = $('.tp-font', box); f.textContent = (s.f || L('앱 기본 글꼴', 'App default font')) + ' ▾'; f.style.fontFamily = family(s.f); };
  const put = patch => { setDef({ ...def(), ...patch }); prev(); };
  box.addEventListener('click', e => { const b = e.target.closest('[data-tp="font"]'); if (b) { e.preventDefault(); pickFont(b, def().f, f => put({ f })); } });
  box.addEventListener('input', e => { const k = e.target.dataset.tp; if (!k) return; put({ [k]: e.target.type === 'checkbox' ? (e.target.checked ? 1 : 0) : e.target.type === 'color' ? e.target.value : +e.target.value || 0 }); });
  prev();
}

NS.Type = { textHTML, DEF, clean, def, cur, setCur, setDef, styleOf, same, family, applyCss, fonts, pickFont, bar, applyPreset, defHTML, bindDef, _menu: menu };
})();
