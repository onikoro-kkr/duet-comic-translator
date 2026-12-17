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
// n1/n2 외곽선·바깥 끄기 (1 = 끔, 두께는 그대로 기억)
// lh 행간(%) · ls 자간(1/1000 em) · al 정렬(0 가운데 · 1 앞 · 2 뒤)
const DEF = { f: '', z: 0, c: '#111111', o: '#ffffff', ow: 3, o2: '#111111', ow2: 1, b: 1, v: 0, lh: 125, ls: 0, al: 0, n1: 0, n2: 0, a: 100 };   // a 글자 불투명도(%)
const KEYS = Object.keys(DEF);
const clean = st => { const o = {}; for (const k of KEYS) o[k] = st?.[k] ?? DEF[k]; o.z = Math.max(0, Math.min(400, +o.z || 0)); o.ow = Math.max(0, Math.min(12, +o.ow || 0)); o.ow2 = Math.max(0, Math.min(6, +o.ow2 || 0)); o.n1 = o.n1 ? 1 : 0; o.n2 = o.n2 ? 1 : 0; o.b = o.b ? 1 : 0; o.v = o.v ? 1 : 0; o.lh = Math.max(60, Math.min(300, Math.round(+o.lh || 125))); o.ls = Math.max(-300, Math.min(800, Math.round(+o.ls || 0))); o.al = [0, 1, 2].includes(+o.al) ? +o.al : 0; o.a = Math.max(5, Math.min(100, Math.round(+o.a || 100))); o.z = Math.round(o.z * 10) / 10; return o; };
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
// 부분 글자 꾸미기(runs): [[시작, 끝, { f 글꼴, k 칸 글자 크기의 배수, c 색, b 굵게 }], …]  (글자 위치는 UTF-16 단위)
const runCss = (r, fill) => (r.f ? `font-family:${family(r.f)};` : '') + (r.k ? `font-size:${+r.k}em;` : '') + (r.b != null ? `font-weight:${r.b ? 700 : 400};` : '') + (fill && r.c ? `color:${r.c};` : '');
function pieces(t, rs){
  if (!rs?.length) return [[t, null]];
  const out = []; let p = 0;
  for (const [a, b, r] of rs) { if (a < p || b > t.length || b <= a) continue; if (a > p) out.push([t.slice(p, a), null]); out.push([t.slice(a, b), r]); p = b; }
  if (p < t.length) out.push([t.slice(p), null]);
  return out;
}
const textHTML = (t, rs) => {
  const ps = pieces(t, rs), h = fill => ps.map(([x, r]) => r ? `<span style="${esc(runCss(r, fill))}">${esc(x)}</span>` : esc(x)).join('');
  return `<span class="tp-txt"><span class="t2">${h(false)}</span><span class="t1">${h(true)}</span></span>`;
};
function applyCss(o, st, pageW){
  if (st.f) ensureFont(st.f);
  o.style.fontFamily = family(st.f);
  o.style.fontWeight = st.b ? '700' : '400';
  o.style.writingMode = st.v ? 'vertical-rl' : '';
  o.style.textShadow = 'none';
  o.style.lineHeight = (st.lh ?? 125) / 100;
  o.style.letterSpacing = st.ls ? (st.ls / 1000) + 'em' : '';
  o.style.textAlign = ['center', 'start', 'end'][st.al || 0];
  o.style.justifyContent = ['center', 'flex-start', 'flex-end'][st.al || 0];
  o.style.setProperty('--ta', st.a < 100 ? String(st.a / 100) : '1');   // 글자(와 효과 그림)만 흐리게, 칸 배경은 그대로
  if (st.z) o.style.fontSize = (st.z * pageW / 1000).toFixed(2) + 'px';
  const k = 2 * pageW / 1000;
  const ow = st.n1 ? 0 : st.ow, ow2 = st.n2 ? 0 : st.ow2;
  const w1 = ow ? Math.max(0.5, ow * k) : 0, w2 = ow2 ? w1 + Math.max(0.8, ow2 * k) : 0;
  const t1 = o.querySelector('.t1'), t2 = o.querySelector('.t2');
  const paint = (e, fill, w, col) => { if (!e) return; e.style.color = fill; e.style.webkitTextStroke = w ? `${w.toFixed(2)}px ${col}` : ''; e.style.paintOrder = 'stroke fill'; };
  if (t1) { paint(t1, st.c, w1, st.o); paint(t2, ow2 ? st.o2 : 'transparent', w2, st.o2); t2.style.visibility = ow2 ? '' : 'hidden'; }
  else paint(o, st.c, w1, st.o);
}

// ---------- 이 PC의 글꼴 ----------
const FALLBACK = ['Malgun Gothic', '맑은 고딕', 'Gulim', 'Dotum', 'Batang', 'Gungsuh', 'NanumGothic', 'NanumMyeongjo', 'NanumBarunGothic', 'Noto Sans KR', 'Noto Serif KR', 'Arial', 'Arial Black', 'Comic Sans MS', 'Impact', 'Segoe UI', 'Times New Roman', 'Verdana', 'Georgia', 'Tahoma', 'Yu Gothic', 'Meiryo', 'MS Gothic'];
const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
let fontsP = null;
const localF = new Set(), fileOf = new Map(), fontOk = new Map(), pending = new Set();
// 글꼴 하나를 실제로 쓸 때만: 이름으로 안 잡히면 그 파일 하나만 이어 붙인다
function ensureFont(name){
  if (!name || fontOk.has(name) || localF.has(String(name).toLowerCase())) return;
  const fo = fileOf.get(name);
  if (!fo) { if (!fontsP) { if (resolves(name)) { fontOk.set(name, true); return; } pending.add(name); fonts(); } return; }
  if (resolves(name)) { fontOk.set(name, true); return; }
  fontOk.set(name, false);
  try { document.fonts.add(new FontFace(name, `url("${fo.url}")`)); } catch {}
}
// 목록에서 미리보기: 이 PC에 설치되어 이름으로 바로 그려지는 글꼴만 (파일로만 있는 글꼴은 골랐을 때 읽는다 — 수백 개를 한꺼번에 읽으면 멈춘다)
const previewable = f => !fileOf.get(f) || fileOf.get(f).sys || fontOk.has(f);
// 이름으로 그 글꼴이 실제로 잡히는지: 대체 글꼴 두 가지와 너비가 모두 같으면 없는 글꼴
let mctx = null;
function resolves(name){
  mctx ||= document.createElement('canvas').getContext('2d');
  const t = 'WMi가나힣あ字 0123', n = `"${String(name).replace(/["\\]/g, '')}"`;
  return ['monospace', 'serif'].some(b => { mctx.font = `40px ${b}`; const w0 = mctx.measureText(t).width; mctx.font = `40px ${n}, ${b}`; return mctx.measureText(t).width !== w0; });
}
function fonts(){
  return fontsP ||= (async () => {
    let fams = [];
    try { if (window.queryLocalFonts) for (const f of await window.queryLocalFonts()) { fams.push(f.family); localF.add(f.family.toLowerCase()); } } catch {}
    // 글꼴 파일을 직접 읽은 목록 (레지스트리·사용자 글꼴 폴더·클립 스튜디오·Adobe 글꼴까지)
    let scanned = [];
    if (api().Native?.listFonts) { try { scanned = await api().Native.listFonts(); } catch {} }
    for (const f of scanned) {
      const name = typeof f === 'string' ? f : f?.family; if (!name) continue;
      fams.push(name);
      // 이름만으로 안 잡힐 수도 있는 글꼴은 파일 위치만 적어 둔다 — 실제로 그 글꼴을 쓸 때 하나만 확인해서 이어 붙인다 (미리 다 재거나 읽지 않는다)
      if (f.url && !localF.has(name.toLowerCase())) fileOf.set(name, { url: f.url, sys: !!f.sys });
    }
    for (const n of pending) ensureFont(n); pending.clear();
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
.tp-txt{display:grid;opacity:var(--ta,1)}.sv-ov>.sv-efw{opacity:var(--ta,1)}
.tp-op input[type=range]{width:64px;vertical-align:middle}.tp-txt>span{grid-area:1/1}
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
.tp-menu button em{margin-left:auto;padding-left:18px;font-style:normal;font-size:11.5px;opacity:.55}
.tp-menu button:disabled{opacity:.4;pointer-events:none}
.tp-menu .ck{width:14px;color:var(--accent)}
.tp-menu hr{border:0;border-top:1px solid var(--line);margin:4px 0}
.tp-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 12px;border-bottom:1px solid var(--line);background:var(--panel);font-size:12.5px;color:var(--ink2);flex:none}
.tp-bar label{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
.tp-bar .tp-font{max-width:200px;height:30px;padding:0 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tp-bar input[type=number]{width:54px;height:28px;border:1px solid var(--line);border-radius:7px;background:var(--card);color:var(--ink);text-align:center;font:inherit}
.tp-bar input[type=color]{width:30px;height:26px;padding:0;border:1px solid var(--line);border-radius:6px;background:none;cursor:pointer}
.tp-bar input[type=range]{width:70px}
.tp-bar .tp-onoff{display:inline-flex;align-items:center;gap:4px}
.tp-bar .tp-onoff input[type=checkbox]{margin:0;accent-color:var(--accent);cursor:pointer}
.tp-bar .tp-onoff.off input[type=color],.tp-bar .tp-onoff.off input[type=range],.tp-bar .tp-onoff.off .tp-rv{opacity:.4}
.tp-bar .tp-rv{font-style:normal;font-size:11px;min-width:20px;color:var(--muted,#888);font-variant-numeric:tabular-nums}
.tp-bar .tp-t{height:28px;min-width:28px;padding:0 8px;border-radius:7px;border:1px solid var(--line);background:var(--card);color:var(--ink);font-weight:700}
.tp-bar .tp-t.on{background:var(--accent);border-color:var(--accent);color:#fff}
.tp-bar .tp-combo{display:inline-flex;align-items:center}
.tp-bar .tp-combo input{border-top-right-radius:0!important;border-bottom-right-radius:0!important}
.tp-bar .tp-dd{height:28px;width:20px;border:1px solid var(--line);border-left:0;border-radius:0 7px 7px 0;background:var(--card);color:var(--ink2);font-size:10px}
.tp-bar .tp-dd:hover{color:var(--accent)}
.tp-bar .tp-scrub{cursor:ew-resize;user-select:none}
body.tp-scrubbing,body.tp-scrubbing *{cursor:ew-resize!important}
.tp-bar .tp-al{display:inline-flex;gap:2px}.tp-bar .tp-al .tp-t{min-width:26px;padding:0 4px;font-weight:400}
.tp-sizes{width:150px;max-height:320px;overflow:auto;padding:4px;display:block}
.tp-sizes button{display:block;width:100%;text-align:left;padding:5px 10px;border-radius:6px;color:var(--ink);font-size:13px}
.tp-sizes button:hover{background:var(--hover)}.tp-sizes button.on{color:var(--accent);font-weight:700}
.tp-bar .tp-zb{display:inline-flex;gap:2px}.tp-bar .tp-zb .tp-t{padding:0 6px;font-weight:600}
.tp-bar .tp-del{order:-1;margin-left:auto}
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
  m.innerHTML = items.map((it, k) => it === '-' ? '<hr>' : `<button data-k="${k}"${it.dis ? ' disabled' : ''}><span class="ck">${it.ck ? '✓' : ''}</span>${esc(it.label)}${it.key ? `<em>${esc(it.key)}</em>` : ''}</button>`).join('');
  document.body.appendChild(m);
  m.style.left = Math.max(8, Math.min(x, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = Math.max(8, Math.min(y, innerHeight - m.offsetHeight - 8)) + 'px';
  m.addEventListener('mousedown', e => { e.stopPropagation(); e.preventDefault(); });   // 글 고치는 칸의 초점·고른 글자를 지킨다
  m.onclick = e => { const b = e.target.closest('button'); if (!b) return; m.remove(); items[+b.dataset.k].fn(); };
  setTimeout(() => document.addEventListener('mousedown', function h(e){ if (m.contains(e.target)) return; m.remove(); document.removeEventListener('mousedown', h, true); }, true), 0);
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
  const row = f => `<div class="tp-row${f === current ? ' on' : ''}" data-f="${esc(f)}"><button class="tp-star${favs().includes(f) ? ' on' : ''}" title="${esc(L('즐겨찾기 (맨 위에 고정)', 'Favorite (pinned to the top)'))}">${favs().includes(f) ? '★' : '☆'}</button><span class="tp-name"${previewable(f) ? ` style="font-family:${esc(family(f))}"` : ` title="${esc(L('고르면 그 글꼴 파일을 읽어 씁니다', 'Loaded from its file when chosen'))}"`}>${esc(f || L('앱 기본 글꼴', 'App default font'))}</span>${f ? `<button class="tp-more" title="${esc(L('묶음에 넣기·빼기', 'Add to / remove from groups'))}">⋯</button>` : ''}</div>`;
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
      ${ctx.copy ? `<button class="tp-add" data-tp="cpy" title="${esc(L('복사 (Ctrl+C): 글을 고치는 중이면 고른 글자만, 아니면 고른 글상자를 통째로. 글꼴·크기 그대로', 'Copy (Ctrl+C): the selected characters while editing, otherwise the whole box, with its font and size'))}"${ctx.canCopy && !ctx.canCopy() ? ' disabled' : ''}>${esc(L('복사', 'Copy'))}</button><button class="tp-add" data-tp="pst" title="${esc(L('붙여넣기 (Ctrl+V): 복사한 글꼴·크기 그대로. 글을 고치는 중이 아니면 새 글상자로', 'Paste (Ctrl+V): keeps the copied font and size; as a new box when not editing'))}">${esc(L('붙여넣기', 'Paste'))}</button>` : ''}
      ${n && ctx.del ? `<button class="tp-add tp-del" data-tp="delbox" title="${esc(L('고른 글상자 지우기 (Delete)', 'Delete the selected text box (Delete)'))}">${esc(L('칸 지우기', 'Delete box'))}</button>` : ''}
      <span class="tp-who" title="${esc(L('말풍선을 누르면 그 칸의 글자를 바꿉니다. 아무 칸도 고르지 않았으면 앞으로 얹을 번역에 쓸 ‘지금 글자 설정’을 바꿉니다.', 'Click a bubble to style it. With nothing selected, this changes the current style used for new text.'))}">${esc(n ? L('고른 칸', 'Selected') : L('지금 글자 설정', 'Current style'))}</span>
      <button class="tp-font" data-tp="font" style="font-family:${esc(family(s.f))}" title="${esc(L('글꼴 (즐겨찾기·묶음)', 'Font (favorites, groups)'))}">${esc(s.f || L('앱 기본 글꼴', 'App default'))} ▾</button>
      <label class="tp-num" title="${esc(L('글자 크기 (0 = 칸에 맞춰 자동). ▾ 목록 · 마우스 휠 ±1 (Shift ±10) · ‘크기’ 글자를 좌우로 끌기 · Ctrl+Shift+< >', 'Size (0 = fit the box). ▾ list · wheel ±1 (Shift ±10) · drag the label · Ctrl+Shift+< >'))}"><span class="tp-scrub" data-scrub="z">${esc(L('크기', 'Size'))}</span><span class="tp-combo"><input type="number" data-tp="z" min="0" max="400" step="1" value="${s.z}" placeholder="${esc(L('자동', 'auto'))}"><button class="tp-dd" data-tp="zlist" tabindex="-1">▾</button></span></label>
      <span class="tp-zb"><button class="tp-t" data-tp="zdn" title="${esc(L('글자 작게 (Ctrl+Shift+<, Alt를 함께 누르면 10씩)', 'Smaller (Ctrl+Shift+<)'))}">가−</button><button class="tp-t" data-tp="zup" title="${esc(L('글자 크게 (Ctrl+Shift+>, Alt를 함께 누르면 10씩)', 'Larger (Ctrl+Shift+>)'))}">가+</button></span>
      <button class="tp-t${s.b ? ' on' : ''}" data-tp="b" title="${esc(L('굵게', 'Bold'))}">B</button>
      <button class="tp-t${s.v ? ' on' : ''}" data-tp="v" title="${esc(L('세로쓰기', 'Vertical'))}">${esc(L('세로', 'Vert'))}</button>
      <label class="tp-num" title="${esc(L('행간 (%) · 휠·끌기로 조절', 'Leading (%) · wheel or drag'))}"><span class="tp-scrub" data-scrub="lh">${esc(L('행간', 'Leading'))}</span><input type="number" data-tp="lh" min="60" max="300" step="5" value="${s.lh}"></label>
      <label class="tp-num" title="${esc(L('자간 (1/1000 글자) · 휠·끌기로 조절', 'Tracking (1/1000 em) · wheel or drag'))}"><span class="tp-scrub" data-scrub="ls">${esc(L('자간', 'Tracking'))}</span><input type="number" data-tp="ls" min="-300" max="800" step="10" value="${s.ls}"></label>
      <span class="tp-al">${[[1, '⇤', L('앞으로 맞춤', 'Align start')], [0, '≡', L('가운데 맞춤', 'Center')], [2, '⇥', L('뒤로 맞춤', 'Align end')]].map(([v, t, n]) => `<button class="tp-t${s.al === v ? ' on' : ''}" data-tp="al" data-v="${v}" title="${esc(n)}">${t}</button>`).join('')}</span>
      <label title="${esc(L('글자색', 'Text color'))}">${esc(L('글자', 'Text'))} <input type="color" data-tp="c" value="${s.c}"></label>
      <label class="tp-onoff${s.n1 ? ' off' : ''}" title="${esc(L('외곽선 켜기·끄기, 색과 두께 (슬라이더 위에서 휠로 조절, Shift 크게)', 'Outline on/off, color and width (wheel over the slider, Shift for bigger steps)'))}"><input type="checkbox" data-tp="x1" ${s.n1 ? '' : 'checked'}>${esc(L('외곽선', 'Outline'))} <input type="color" data-tp="o" value="${s.o}"><input type="range" data-tp="ow" min="0" max="12" step="0.5" value="${s.ow}"><em class="tp-rv">${s.ow}</em></label>
      <label class="tp-onoff${s.n2 ? ' off' : ''}" title="${esc(L('바깥 테두리 켜기·끄기: 외곽선 밖에 한 겹 더 두르는 얇은 선 (슬라이더 위에서 휠로 조절)', 'Outer border on/off: a thin line around the outline (wheel over the slider)'))}"><input type="checkbox" data-tp="x2" ${s.n2 ? '' : 'checked'}>${esc(L('바깥', 'Outer'))} <input type="color" data-tp="o2" value="${s.o2}"><input type="range" data-tp="ow2" min="0" max="6" step="0.5" value="${s.ow2}" style="width:50px"><em class="tp-rv">${s.ow2}</em></label>
      <label class="tp-op" title="${esc(L('글자 불투명도 (슬라이더 위에서 휠로 조절, Shift 크게). 칸 배경은 그대로', 'Text opacity (wheel over the slider, Shift for bigger steps)'))}">${esc(L('불투명', 'Opacity'))} <input type="range" data-tp="a" min="5" max="100" step="5" value="${s.a}"><em class="tp-rv">${s.a}</em>%</label>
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
    if (k === 'al') return ctx.apply({ al: +b.dataset.v });
    if (k === 'zup' || k === 'zdn') return bumpZ(ctx, (k === 'zup' ? 2 : -2) * (e.altKey ? 5 : 1));
    if (k === 'delbox') return ctx.del?.();
    if (k === 'cpy') return ctx.copy?.();
    if (k === 'pst') return ctx.paste?.();
    if (k === 'zlist') return sizeList(b, s.z, z => ctx.apply({ z }));
    if (k === 'def') return ctx.apply(def(), true);
    if (k === 'inv') return ctx.apply({ c: s.o, o: s.c, o2: s.c, ow: s.ow || 2, n1: 0 });
    if (k === 'hollow') return ctx.apply({ c: '#ffffff', o: '#111111', ow: Math.max(1.5, s.ow || 0), o2: '#ffffff', n1: 0 });
    if (k === 'pre') return applyPreset(+b.dataset.k, ctx);
    if (k === 'save') return savePreset(s, render);
  });
  // 슬라이더를 움직이면 꺼져 있던 외곽선·바깥도 켠다
  const onFor = k => k === 'ow' || k === 'o' ? { n1: 0 } : k === 'ow2' || k === 'o2' ? { n2: 0 } : {};
  host.addEventListener('change', e => {
    const k = e.target.dataset.tp; if (!k || e.target.type === 'range') return;
    if (k === 'x1' || k === 'x2') return ctx.apply({ [k === 'x1' ? 'n1' : 'n2']: e.target.checked ? 0 : 1 });
    if (e.target.type === 'color') return ctx.apply({ [k]: e.target.value, ...onFor(k) });
    ctx.apply({ [k]: e.target.type === 'number' ? +e.target.value || 0 : e.target.value });
  });
  // 색·두께는 끄는 동안 바로 보여 주고, 손을 뗄 때 한 번만 되돌리기 기록에 남긴다
  host.addEventListener('input', e => {
    const k = e.target.dataset.tp; if (!k || e.target.type === 'number' || e.target.type === 'checkbox') return;
    if (e.target.type === 'range') { const rv = e.target.nextElementSibling; if (rv?.classList.contains('tp-rv')) rv.textContent = e.target.value; }
    ctx.preview?.({ [k]: e.target.type === 'range' ? +e.target.value : e.target.value, ...onFor(k) });
  });
  host.addEventListener('change', e => { if (e.target.type === 'range') ctx.apply({ [e.target.dataset.tp]: +e.target.value, ...onFor(e.target.dataset.tp) }); });
  // 숫자 칸: 마우스 휠로 ±1 (Shift ±10, 행간·자간은 그 칸의 step 단위)
  host.addEventListener('wheel', e => {
    const inp = e.target.closest('input[type=number][data-tp], input[type=range][data-tp]'); if (!inp) return;
    e.preventDefault();
    if (inp.type === 'range') {                                // 외곽선·바깥 두께: 휠 한 칸에 0.5 (Shift 2)
      const st = +inp.step || 0.5, d = (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? Math.max(2, st * 4) : st);
      inp.value = Math.max(+inp.min, Math.min(+inp.max, Math.round(((+inp.value || 0) + d) / st) * st));
      const rv = inp.nextElementSibling; if (rv?.classList.contains('tp-rv')) rv.textContent = inp.value;
      const k = inp.dataset.tp; clearTimeout(inp._t);
      ctx.preview?.({ [k]: +inp.value, ...onFor(k) });
      inp._t = setTimeout(() => ctx.apply({ [k]: +inp.value, ...onFor(k) }), 350);
      return;
    }
    const st = +inp.step || 1, d = (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? st * 10 : st);
    const v = Math.max(+inp.min, Math.min(+inp.max, (+inp.value || 0) + d));
    inp.value = Math.round(v * 10) / 10; clearTimeout(inp._t);
    ctx.preview?.({ [inp.dataset.tp]: +inp.value });
    inp._t = setTimeout(() => ctx.apply({ [inp.dataset.tp]: +inp.value }), 350);
  }, { passive: false });
  // 버튼을 눌러도 글상자 안의 커서·고른 글자를 놓치지 않게 (초점을 옮기지 않는다)
  host.addEventListener('mousedown', e => { const b = e.target.closest('button'); if (b && !e.target.closest('[data-scrub]')) e.preventDefault(); });
  // 포토샵처럼 이름(‘크기’ 등)을 좌우로 끌어 값 바꾸기
  host.addEventListener('mousedown', e => {
    const lab = e.target.closest('[data-scrub]'); if (!lab || e.button !== 0) return;
    e.preventDefault();
    const k = lab.dataset.scrub, inp = host.querySelector(`input[data-tp="${k}"]`); if (!inp) return;
    const x0 = e.clientX, v0 = +inp.value || (k === 'z' ? Math.round(ctx.size?.() || 0) : 0), stp = +inp.step || 1;
    let moved = false;
    const mv = ev => { const v = Math.max(+inp.min, Math.min(+inp.max, v0 + Math.round((ev.clientX - x0) / 3) * stp * (ev.shiftKey ? 5 : 1))); if (v !== +inp.value) { moved = true; inp.value = v; ctx.preview?.({ [k]: v }); } };
    const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); document.body.classList.remove('tp-scrubbing'); if (moved) ctx.apply({ [k]: +inp.value }); };
    document.body.classList.add('tp-scrubbing');
    addEventListener('mousemove', mv); addEventListener('mouseup', up);
  });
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
// 글자 크기 한 단계 키우기·줄이기 (자동 크기면 지금 보이는 크기에서 시작)
function bumpZ(ctx, d){
  const s = ctx.get().style, z0 = s.z || Math.round(ctx.size?.() || 20);
  ctx.apply({ z: Math.max(1, Math.min(400, Math.round((z0 + d) * 10) / 10)) });
}
// 크기 목록 (10 단위)
function sizeList(anchor, cur, onPick){
  document.querySelector('.tp-sizes')?.remove();
  const p = document.createElement('div'); p.className = 'tp-pop tp-sizes';
  const vals = [0, 5, 8, ...Array.from({ length: 15 }, (_, i) => (i + 1) * 10), 200, 250, 300, 400];
  p.innerHTML = vals.map(v => `<button data-v="${v}" class="${v === +cur ? 'on' : ''}">${v ? v : esc(L('자동 (칸에 맞춤)', 'Auto (fit box)'))}</button>`).join('');
  document.body.appendChild(p);
  const r = anchor.closest('.tp-combo')?.getBoundingClientRect() || anchor.getBoundingClientRect();
  p.style.left = Math.max(8, Math.min(r.left, innerWidth - p.offsetWidth - 8)) + 'px';
  p.style.top = Math.min(r.bottom + 4, innerHeight - p.offsetHeight - 8) + 'px';
  p.querySelector('.on')?.scrollIntoView({ block: 'center' });
  const close = () => { p.remove(); removeEventListener('mousedown', out, true); };
  const out = e => { if (!p.contains(e.target)) close(); };
  setTimeout(() => addEventListener('mousedown', out, true), 0);
  p.addEventListener('mousedown', e => e.preventDefault());       // 글을 고치던 칸의 선택이 풀리지 않게
  p.addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b) { close(); onPick(+b.dataset.v); } });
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
    <label><input type="checkbox" data-tp="n1" data-inv="1" ${s.n1 ? '' : 'checked'}> ${esc(L('외곽선', 'Outline'))} <input type="color" data-tp="o" value="${s.o}"> <input type="range" data-tp="ow" min="0" max="12" step="0.5" value="${s.ow}" style="width:80px"></label>
    <label title="${esc(L('외곽선 밖의 얇은 테두리 (0 = 없음)', 'Thin border outside the outline (0 = none)'))}"><input type="checkbox" data-tp="n2" data-inv="1" ${s.n2 ? '' : 'checked'}> ${esc(L('바깥 테두리', 'Outer border'))} <input type="color" data-tp="o2" value="${s.o2}"> <input type="range" data-tp="ow2" min="0" max="6" step="0.5" value="${s.ow2}" style="width:60px"></label>
    <div class="tp-prev" id="tpPrev">${esc(L('가나다 번역 글자 ABC', 'Translated text Aa'))}</div>
  </div>`;
}
function bindDef(root){
  const box = $('#tpDef', root); if (!box) return;
  const prev = () => { const s = def(), p = $('#tpPrev', box); if (!p.querySelector('.t1')) p.innerHTML = textHTML(p.textContent); applyCss(p, { ...s, z: 0 }, 900); p.style.fontSize = '24px'; const f = $('.tp-font', box); f.textContent = (s.f || L('앱 기본 글꼴', 'App default font')) + ' ▾'; f.style.fontFamily = family(s.f); };
  const put = patch => { setDef({ ...def(), ...patch }); prev(); };
  box.addEventListener('click', e => { const b = e.target.closest('[data-tp="font"]'); if (b) { e.preventDefault(); pickFont(b, def().f, f => put({ f })); } });
  box.addEventListener('input', e => { const k = e.target.dataset.tp; if (!k) return; put({ [k]: e.target.type === 'checkbox' ? (e.target.checked ^ !!e.target.dataset.inv ? 1 : 0) : e.target.type === 'color' ? e.target.value : +e.target.value || 0 }); });
  box.addEventListener('wheel', e => {
    const r = e.target.closest('input[type=range][data-tp]'); if (!r) return;
    e.preventDefault(); const st = +r.step || 0.5;
    r.value = Math.max(+r.min, Math.min(+r.max, (+r.value || 0) + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 2 : st)));
    put({ [r.dataset.tp]: +r.value });
  }, { passive: false });
  prev();
}

NS.Type = { textHTML, pieces, runCss, sizeList, bumpZ, DEF, clean, def, cur, setCur, setDef, styleOf, same, family, applyCss, fonts, _fontsReset: () => { fontsP = null; }, pickFont, bar, applyPreset, defHTML, bindDef, _menu: menu };
})();
