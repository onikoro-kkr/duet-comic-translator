/* =====================================================================
   Duet 추가 기능 — 글자 효과 (클립 스튜디오처럼)
   ---------------------------------------------------------------------
   글상자 하나에 붙는 효과 seg.ef:
     wp  메시 변형  { n, m, p:[[dx,dy]…] }  격자점 (n+1)×(m+1)개의 어긋남 (격자 크기에 대한 비율)
     rot 회전(도) · rc 회전 중심 [x,y] (칸에 대한 비율) · tt 중심을 옮길 때 그림이 튀지 않게 하는 평행 이동 [x,y] (칸 비율)
     sk  기울기(도)
     tm  부분 지우기 획 [{ w, r?:1(되살리기), p:[x,y,…] }] (칸에 대한 비율)
     tr  잔상 { a: 움직이는 방향(도), d: 길이(글자 크기의 %), n: 개수, b: 흐림 0/1 }
     jt  흔들림(0~100) · sd 흔들림 씨앗
   효과가 있는 칸은 글자를 캔버스로 그려(paintText) 위 순서로 바꾼 그림을 칸 위에 얹고, DOM 글자는 감춘다.
   내보내기도 같은 그림을 쓴다.
   ===================================================================== */
(() => {
'use strict';
const NS = window.DuetOCR; if (!NS) return;
let H = null, panel = null, mode = null, open = false;
const L = (ko, en) => (NS._api()?.UI_LANG || 'ko') === 'ko' ? ko : en;
const $ = (s, el = document) => el.querySelector(s);
const clone = o => o ? JSON.parse(JSON.stringify(o)) : {};
const R2D = 180 / Math.PI;

function has(ef){
  if (!ef) return false;
  return !!((ef.wp && ef.wp.p?.some(q => q[0] || q[1])) || ef.rot || ef.sk || ef.tm?.length || (ef.tr && ef.tr.d > 0 && ef.tr.n > 0) || ef.jt);
}
function tidy(ef){
  ef = clone(ef);
  if (ef.wp && !ef.wp.p?.some(q => q[0] || q[1])) delete ef.wp;
  for (const k of ['rot', 'sk', 'jt']) if (!ef[k]) delete ef[k];
  if (!ef.tm?.length) delete ef.tm;
  if (ef.tr && !(ef.tr.d > 0 && ef.tr.n > 0)) delete ef.tr;
  if (!ef.rot && !ef.wp) { delete ef.rc; delete ef.tt; }
  return has(ef) ? ef : undefined;
}

// ---------- 그리기 ----------
const rnd = (seed, i) => { let x = Math.sin((i + 1) * 12.9898 + seed * 78.233) * 43758.5453; return x - Math.floor(x); };
// 삼각형 하나를 아핀 변환으로 옮겨 그린다 (메시 변형)
function tri(x, img, s, d){
  const [[x0, y0], [x1, y1], [x2, y2]] = s, [[u0, v0], [u1, v1], [u2, v2]] = d;
  const den = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0); if (!den) return;
  const a = ((u1 - u0) * (y2 - y0) - (u2 - u0) * (y1 - y0)) / den, c = ((u2 - u0) * (x1 - x0) - (u1 - u0) * (x2 - x0)) / den;
  const b = ((v1 - v0) * (y2 - y0) - (v2 - v0) * (y1 - y0)) / den, dd = ((v2 - v0) * (x1 - x0) - (v1 - v0) * (x2 - x0)) / den;
  const e = u0 - a * x0 - c * y0, f = v0 - b * x0 - dd * y0;
  const cx = (u0 + u1 + u2) / 3, cy = (v0 + v1 + v2) / 3, grow = p => { const dx = p[0] - cx, dy = p[1] - cy, l = Math.hypot(dx, dy) || 1; return [p[0] + dx / l * 0.8, p[1] + dy / l * 0.8]; };
  const [p0, p1, p2] = d.map(grow);
  x.save(); x.beginPath(); x.moveTo(p0[0], p0[1]); x.lineTo(p1[0], p1[1]); x.lineTo(p2[0], p2[1]); x.closePath(); x.clip();
  x.transform(a, b, c, dd, e, f); x.drawImage(img, 0, 0); x.restore();
}
// 칸(o)의 글자에 효과를 입힌 그림을 칸 위에 얹는다. opt.scale: 그림 배율, opt.edit: 뒤틀기 손잡이 보이기
function paint(o, ef, opt = {}){
  o.querySelector(':scope > .sv-efw')?.remove();
  ef = ef || {};
  const on = has(ef) || opt.edit || opt.force;
  o.classList.toggle('fxon', !!on);
  if (!on || !NS.Draw?.boxOps) return null;
  const mg = opt.grid || 4, wp = ef.wp || (opt.edit || opt.force ? { n: mg, m: Math.max(2, Math.round(mg * 0.75)), p: [] } : null);
  const s = opt.scale || 1, W = o.offsetWidth, Hh = o.offsetHeight; if (!W || !Hh) return null;
  const g = NS.Draw.boxOps(o); g.bg = null;
  const fs = parseFloat(getComputedStyle(o).fontSize) || 16;
  // 흔들림: 글자마다 조금씩 어긋나고 기울고 크기가 다르게 (씨앗이 같으면 늘 같은 모양)
  if (ef.jt) { const k = ef.jt / 100, sd = ef.sd || 1; g.glyphs.forEach((q, i) => { q.jx = (rnd(sd, i * 4) - 0.5) * 2 * k * fs * 0.16; q.jy = (rnd(sd, i * 4 + 1) - 0.5) * 2 * k * fs * 0.2; q.jr = (rnd(sd, i * 4 + 2) - 0.5) * 2 * k * 0.4; q.js = 1 + (rnd(sd, i * 4 + 3) - 0.5) * 2 * k * 0.18; }); }
  // 격자: 칸과 글자를 함께 덮는 범위 + 테두리 여유
  let gx0 = 0, gy0 = 0, gx1 = W, gy1 = Hh;
  for (const q of g.glyphs) { gx0 = Math.min(gx0, q.x); gy0 = Math.min(gy0, q.y); gx1 = Math.max(gx1, q.x + q.w); gy1 = Math.max(gy1, q.y + q.h); }
  const pad = fs * 0.35 + (g.s2 ? g.s2[0] : g.s1[0]) + 2;
  gx0 -= pad; gy0 -= pad; gx1 += pad; gy1 += pad;
  const tr = ef.tr && ef.tr.d > 0 && ef.tr.n > 0 ? ef.tr : null, tlen = tr ? tr.d / 100 * fs : 0;
  const M = Math.ceil(Math.max(W, Hh) * 0.6 + tlen + pad);
  const CW = Math.ceil((W + 2 * M) * s), CH = Math.ceil((Hh + 2 * M) * s);
  if (CW * CH > 64e6) return null;
  const mk = () => { const c = document.createElement('canvas'); c.width = CW; c.height = CH; return c; };
  // 1) 글자 그리기
  const R = mk(), rx = R.getContext('2d'); rx.setTransform(s, 0, 0, s, M * s, M * s);
  NS.Draw.paintText(rx, [g]);
  // 2) 기울기 + 메시 변형
  const n = wp?.n || 1, m = wp?.m || 1, P = wp?.p || [], Gw = gx1 - gx0, Gh = gy1 - gy0, gcy = (gy0 + gy1) / 2;
  const tk = Math.tan((ef.sk || 0) / R2D);
  const base = (i, j) => [gx0 + Gw * i / n, gy0 + Gh * j / m];
  const dest = (i, j) => { const [bx, by] = base(i, j), q = P[j * (n + 1) + i] || [0, 0]; return [bx + (by - gcy) * -tk + q[0] * Gw, by + q[1] * Gh]; };
  let O = R;
  if (ef.sk || P.some(q => q && (q[0] || q[1]))) {
    O = mk(); const ox = O.getContext('2d');
    const S = (i, j) => { const [a, b] = base(i, j); return [(a + M) * s, (b + M) * s]; }, D = (i, j) => { const [a, b] = dest(i, j); return [(a + M) * s, (b + M) * s]; };
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
      tri(ox, R, [S(i, j), S(i + 1, j), S(i + 1, j + 1)], [D(i, j), D(i + 1, j), D(i + 1, j + 1)]);
      tri(ox, R, [S(i, j), S(i + 1, j + 1), S(i, j + 1)], [D(i, j), D(i + 1, j + 1), D(i, j + 1)]);
    }
  }
  // 3) 잔상: 움직이는 반대쪽으로 옅어지며 늘어선다
  let F = O;
  if (tr) {
    F = mk(); const fx = F.getContext('2d'), a = tr.a / R2D, ux = -Math.cos(a), uy = Math.sin(a);
    for (let k = tr.n; k >= 1; k--) {
      const t = k / tr.n; fx.globalAlpha = 0.5 * (1 - t * 0.85);
      if (tr.b) fx.filter = `blur(${(t * tlen * 0.08 * s).toFixed(1)}px)`;
      fx.drawImage(O, ux * tlen * t * s, uy * tlen * t * s);
      fx.filter = 'none';
    }
    fx.globalAlpha = 1; fx.drawImage(O, 0, 0);
  }
  // 4) 부분 지우기 (되살리기 획은 지운 자국을 다시 덮는다)
  if (ef.tm?.length) {
    const mask = mk(), mx = mask.getContext('2d'); mx.lineCap = mx.lineJoin = 'round';
    for (const st of ef.tm) {
      mx.globalCompositeOperation = st.r ? 'destination-out' : 'source-over';
      mx.strokeStyle = mx.fillStyle = '#000'; mx.lineWidth = Math.max(1, st.w * W * s);
      const p = st.p, X = k => (M + p[k] * W) * s, Y = k => (M + p[k + 1] * Hh) * s;
      if (p.length === 2) { mx.beginPath(); mx.arc(X(0), Y(0), mx.lineWidth / 2, 0, Math.PI * 2); mx.fill(); continue; }
      mx.beginPath(); mx.moveTo(X(0), Y(0)); for (let k = 2; k < p.length; k += 2) mx.lineTo(X(k), Y(k)); mx.stroke();
    }
    if (F === R || F === O) { const c = mk(); c.getContext('2d').drawImage(F, 0, 0); F = c; }
    const fx = F.getContext('2d'); fx.globalCompositeOperation = 'destination-out'; fx.drawImage(mask, 0, 0); fx.globalCompositeOperation = 'source-over';
  }
  // 5) 회전(중심점 기준)은 얹을 때 CSS로
  const rc = ef.rc || [0.5, 0.5], tt = ef.tt || [0, 0], org = [M + rc[0] * W, M + rc[1] * Hh];
  const wr = document.createElement('div'); wr.className = 'sv-efw';
  Object.assign(wr.style, { left: -M + 'px', top: -M + 'px', width: W + 2 * M + 'px', height: Hh + 2 * M + 'px', transformOrigin: `${org[0]}px ${org[1]}px`, transform: `translate(${tt[0] * W}px, ${tt[1] * Hh}px) rotate(${ef.rot || 0}deg)` });
  F.className = 'sv-efc'; Object.assign(F.style, { width: '100%', height: '100%' }); wr.append(F);
  const pts = []; for (let j = 0; j <= m; j++) for (let i = 0; i <= n; i++) { const [a, b] = dest(i, j); pts.push([a + M, b + M]); }
  wr._geo = { M, W, H: Hh, n, m, Gw, Gh, gx0, gy0, gcy, tk, org, rot: ef.rot || 0, tt: [tt[0] * W, tt[1] * Hh], pts };
  if (opt.edit) editOverlay(wr);
  o.append(wr);
  return wr;
}
// 뒤틀기 손잡이: 촘촘한 격자선과 점, 회전 중심
function editOverlay(wr){
  const G = wr._geo, ns = 'http://www.w3.org/2000/svg', W = G.W + 2 * G.M, Hh = G.H + 2 * G.M;
  const sv = document.createElementNS(ns, 'svg'); sv.setAttribute('class', 'sv-mesh'); sv.setAttribute('width', W); sv.setAttribute('height', Hh); sv.setAttribute('viewBox', `0 0 ${W} ${Hh}`);
  const pt = (i, j) => G.pts[j * (G.n + 1) + i];
  let d = '';
  for (let j = 0; j <= G.m; j++) { d += 'M' + pt(0, j).join(','); for (let i = 1; i <= G.n; i++) d += 'L' + pt(i, j).join(','); }
  for (let i = 0; i <= G.n; i++) { d += 'M' + pt(i, 0).join(','); for (let j = 1; j <= G.m; j++) d += 'L' + pt(i, j).join(','); }
  let h = `<path d="${d}" class="ln"/>`;
  G.pts.forEach((q, k) => { h += `<rect x="${q[0] - 4}" y="${q[1] - 4}" width="8" height="8" class="pt" data-k="${k}"/>`; });
  h += `<g class="ctr"><circle cx="${G.org[0]}" cy="${G.org[1]}" r="7"/><path d="M${G.org[0] - 11},${G.org[1]}h22M${G.org[0]},${G.org[1] - 11}v22"/></g>`;
  sv.innerHTML = h; wr.append(sv); wr.classList.add('edit');
}

// ---------- 고른 칸에서 누르기: 뒤틀기·회전·중심점 / 부분 지우기 ----------
// 화면 좌표 → 효과 그림 안의 좌표 (회전·이동을 되돌린 자리)
function local(wr, o, cx, cy){
  const G = wr._geo, r = o.getBoundingClientRect();
  const X = cx - (r.left - G.M) - G.org[0] - G.tt[0], Y = cy - (r.top - G.M) - G.org[1] - G.tt[1], a = -G.rot / R2D;
  return [G.org[0] + X * Math.cos(a) - Y * Math.sin(a), G.org[1] + X * Math.sin(a) + Y * Math.cos(a)];
}
function down(e){
  if (!mode || e.button !== 0 || !H) return false;
  const i = H.sel(); if (i < 0) return false;
  const o = H.boxEl(i), x = H.segs()[i]; if (!o || !x) return false;
  e.preventDefault(); e.stopPropagation();
  let ef = clone(x.ef);
  // 효과 그림이 아직 없으면 (효과 없음) 빈 효과로 그려 좌표를 얻는다
  let wr = o.querySelector(':scope > .sv-efw') || paint(o, ef, { scale: devicePixelRatio, force: true, grid: H.st().fxGrid });
  if (!wr) return true;
  const G = wr._geo;
  if (mode === 'erase') {
    const w = (H.st().fxBrush || 6) / 100, rs = e.altKey ? 1 : 0, st = { w, ...(rs ? { r: 1 } : {}), p: [] };
    const add = ev => { const [lx, ly] = local(wr, o, ev.clientX, ev.clientY); st.p.push(+((lx - G.M) / G.W).toFixed(4), +((ly - G.M) / G.H).toFixed(4)); };
    add(e);
    ef.tm = [...(ef.tm || []), st];
    let raf = 0; const redraw = () => { raf = 0; wr = paint(o, ef, { scale: devicePixelRatio, force: true, grid: H.st().fxGrid }) || wr; };
    redraw();
    const mv = ev => { add(ev); if (!raf) raf = requestAnimationFrame(redraw); };
    const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); cancelAnimationFrame(raf); H.commit(i, tidy(ef), rs ? L('글자 되살리기', 'Restore text') : L('글자 일부 지우기', 'Erase part of text')); };
    addEventListener('mousemove', mv); addEventListener('mouseup', up);
    return true;
  }
  // 뒤틀기: 가까운 격자점 → 점 옮기기 / 중심점 → 중심 옮기기 / 격자 밖 → 회전
  const [lx, ly] = local(wr, o, e.clientX, e.clientY);
  let best = -1, bd = 12;
  G.pts.forEach((q, k) => { const dd = Math.hypot(q[0] - lx, q[1] - ly); if (dd < bd) { bd = dd; best = k; } });
  const dc = Math.hypot(G.org[0] - lx, G.org[1] - ly);
  const n = G.n, m = G.m;
  if (!ef.wp) ef.wp = { n, m, p: [] };
  const P = ef.wp.p; for (let k = 0; k < (n + 1) * (m + 1); k++) P[k] = P[k] || [0, 0];
  let raf = 0, cur = ef; const redraw = () => { raf = 0; paint(o, cur, { scale: devicePixelRatio, edit: true, grid: n }); };
  let label = '', mv;
  if (dc < 12 && (best < 0 || dc < bd)) {
    label = L('회전 중심 옮기기', 'Move rotation center');
    const rc0 = ef.rc || [0.5, 0.5], tt0 = ef.tt || [0, 0], a = (ef.rot || 0) / R2D;
    mv = ev => {
      const [qx, qy] = local(wr, o, ev.clientX, ev.clientY);
      const rc = [(qx - G.M) / G.W, (qy - G.M) / G.H], dx = (rc[0] - rc0[0]) * G.W, dy = (rc[1] - rc0[1]) * G.H;
      // 그림이 제자리에 있도록 평행 이동으로 보정: t' = t + (R - I)(o' - o)
      const ex = Math.cos(a) * dx - Math.sin(a) * dy - dx, ey = Math.sin(a) * dx + Math.cos(a) * dy - dy;
      cur = { ...ef, rc: rc.map(v => +v.toFixed(4)), tt: [+(tt0[0] + ex / G.W).toFixed(4), +(tt0[1] + ey / G.H).toFixed(4)] };
      if (!raf) raf = requestAnimationFrame(redraw);
    };
  } else if (best >= 0) {
    label = L('글자 뒤틀기', 'Warp text');
    const j = Math.floor(best / (n + 1)), i = best % (n + 1), q0 = P[best].slice(), x0 = lx, y0 = ly;
    mv = ev => {
      const [qx, qy] = local(wr, o, ev.clientX, ev.clientY);
      const p = P.map(v => v.slice()); p[best] = [+(q0[0] + (qx - x0) / G.Gw).toFixed(4), +(q0[1] + (qy - y0) / G.Gh).toFixed(4)];
      // Shift: 둘레 점도 부드럽게 따라온다
      if (ev.shiftKey) for (let jj = 0; jj <= m; jj++) for (let ii = 0; ii <= n; ii++) { const k = jj * (n + 1) + ii; if (k === best) continue; const dd = Math.hypot(ii - i, jj - j), wgt = Math.max(0, 1 - dd / 2); if (wgt > 0) p[k] = [P[k][0] + (p[best][0] - q0[0]) * wgt * 0.6, P[k][1] + (p[best][1] - q0[1]) * wgt * 0.6]; }
      cur = { ...ef, wp: { n, m, p } };
      if (!raf) raf = requestAnimationFrame(redraw);
    };
  } else {
    const xs = G.pts.map(q => q[0]), ys = G.pts.map(q => q[1]);
    const inside = lx > Math.min(...xs) && lx < Math.max(...xs) && ly > Math.min(...ys) && ly < Math.max(...ys);
    if (inside) { e.stopPropagation(); return false; }        // 격자 안: 칸 옮기기는 뷰어가
    label = L('글자 회전', 'Rotate text');
    const r = o.getBoundingClientRect(), ocx = r.left - G.M + G.org[0] + G.tt[0], ocy = r.top - G.M + G.org[1] + G.tt[1];
    const a0 = Math.atan2(e.clientY - ocy, e.clientX - ocx), rot0 = ef.rot || 0;
    mv = ev => {
      let rot = rot0 + (Math.atan2(ev.clientY - ocy, ev.clientX - ocx) - a0) * R2D;
      if (ev.shiftKey) rot = Math.round(rot / 15) * 15;
      rot = ((rot + 540) % 360) - 180;
      cur = { ...ef, rot: +rot.toFixed(1) };
      if (!raf) raf = requestAnimationFrame(redraw);
      H.tip?.(ev, `${Math.round(rot)}°`);
    };
  }
  const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); cancelAnimationFrame(raf); H.tip?.(); if (cur !== ef) H.commit(i, tidy(cur), label); else H.redraw(); };
  addEventListener('mousemove', mv); addEventListener('mouseup', up);
  return true;
}

// 고른 칸 위의 회전 손잡이(각도기)를 끌어 돌리기 — 클립 스튜디오처럼. 중심점(없으면 칸 가운데) 기준, Shift 15°씩
function rotateDrag(e, i){
  if (!H || e.button !== 0) return false;
  const o = H.boxEl(i), x = H.segs()[i]; if (!o || !x) return false;
  e.preventDefault(); e.stopPropagation();
  const ef = clone(x.ef), r = o.getBoundingClientRect(), rc = ef.rc || [0.5, 0.5], tt = ef.tt || [0, 0];
  const ocx = r.left + rc[0] * r.width + tt[0] * r.width, ocy = r.top + rc[1] * r.height + tt[1] * r.height;
  const a0 = Math.atan2(e.clientY - ocy, e.clientX - ocx), rot0 = ef.rot || 0;
  let cur = ef, raf = 0;
  const redraw = () => { raf = 0; paint(o, cur, { scale: devicePixelRatio, edit: mode === 'warp', force: true, grid: H.st().fxGrid }); const g = o.querySelector('.sv-rot'); if (g) g.style.transform = `translateX(-50%) rotate(${cur.rot || 0}deg)`; };
  const mv = ev => {
    let rot = rot0 + (Math.atan2(ev.clientY - ocy, ev.clientX - ocx) - a0) * R2D;
    if (ev.shiftKey) rot = Math.round(rot / 15) * 15;
    rot = ((rot + 540) % 360) - 180;
    cur = { ...ef, rot: +rot.toFixed(1) };
    if (!raf) raf = requestAnimationFrame(redraw);
    H.tip?.(ev, `${Math.round(rot)}°`);
  };
  const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); cancelAnimationFrame(raf); H.tip?.(); if (cur !== ef) H.commit(i, tidy(cur), L('글상자 회전', 'Rotate text box')); else H.redraw(); };
  addEventListener('mousemove', mv); addEventListener('mouseup', up);
  return true;
}
// ---------- 패널: ‘글자 효과’ (접어 두고 필요할 때 펼친다) ----------
function attach(hooks, host){
  H = hooks; panel = host; open = !!H.st().fxOpen;
  host.addEventListener('click', onClick);
  host.addEventListener('input', onInput);
  host.addEventListener('change', onChange);
  renderPanel();
}
const efNow = () => { const i = H.sel(), x = i >= 0 ? H.segs()[i] : null; return x ? clone(x.ef) : null; };
function renderPanel(){
  if (!panel || !H) return;
  const vis = H.visible(); panel.hidden = !vis; if (!vis) return;
  const i = H.sel(), x = i >= 0 ? H.segs()[i] : null, ef = x?.ef || {};
  if (!x && mode) setMode(null, true);
  const on = has(ef);
  let h = `<button class="fx-tog" data-fx="tog">${open ? '▾' : '▸'} ${L('글자 효과', 'Text effects')}${on ? ' <i class="fx-dot" title="' + L('이 글상자에 효과가 있습니다', 'This box has effects') + '"></i>' : ''}</button>`;
  if (open) {
    if (!x) h += `<div class="fx-note">${L('글상자를 고르면 뒤틀기·부분 지우기·움직임 효과를 쓸 수 있습니다.', 'Select a text box to warp, erase parts or add motion.')}</div>`;
    else {
      const t = ef.tr || {}, grid = ef.wp?.n || H.st().fxGrid || 4;
      h += `<div class="fx-sub">${L('모양', 'Shape')}</div>
      <div class="fx-row"><button class="fx-b${mode === 'warp' ? ' on' : ''}" data-fx="warp" title="${L('격자점을 끌어 글자를 뒤틉니다 · 가운데 ⊕ 중심점을 옮기고, 격자 밖을 끌면 그 점을 기준으로 회전 (Shift 15°) · 점을 Shift+끌면 둘레도 함께 · Esc 끝내기', 'Drag mesh points to warp · move the ⊕ center, drag outside the mesh to rotate around it (Shift 15°) · Shift+drag a point to pull its neighbours · Esc to finish')}">◇ ${L('뒤틀기', 'Warp')}</button>
        <label title="${L('격자 촘촘함', 'Mesh density')}">${L('격자', 'Mesh')} <select data-fx="grid">${[2, 3, 4, 6, 8].map(v => `<option value="${v}"${v === grid ? ' selected' : ''}>${v}×${Math.max(2, Math.round(v * 0.75))}</option>`).join('')}</select></label>
        <button class="fx-s" data-fx="resetwp" title="${L('뒤틀기·회전·기울기 되돌리기', 'Reset warp, rotation and slant')}">↺</button></div>
      <div class="fx-row"><label class="fx-sl" title="${L('회전 (뒤틀기에서 격자 밖을 끌어도 됩니다)', 'Rotation (or drag outside the mesh in Warp)')}">${L('회전', 'Rotate')} <input type="range" data-fx="rot" min="-180" max="180" step="1" value="${Math.round(ef.rot || 0)}"><em>${Math.round(ef.rot || 0)}°</em></label></div>
      <div class="fx-row"><label class="fx-sl" title="${L('기울기 (이탤릭처럼)', 'Slant (like italics)')}">${L('기울기', 'Slant')} <input type="range" data-fx="sk" min="-45" max="45" step="1" value="${Math.round(ef.sk || 0)}"><em>${Math.round(ef.sk || 0)}°</em></label></div>
      <div class="fx-sub">${L('부분 지우기', 'Erase part')}</div>
      <div class="fx-row"><button class="fx-b${mode === 'erase' ? ' on' : ''}" data-fx="erase" title="${L('글자 위를 칠해 일부를 지웁니다 (그림 뒤로 숨기기 등) · Alt+칠하기 되살리기 · Ctrl+Z 되돌리기 · Esc 끝내기', 'Paint over the text to erase parts · Alt+paint to restore · Ctrl+Z to undo · Esc to finish')}">⌫ ${L('글자 지우개', 'Text eraser')}</button>
        <label class="fx-sl sm" title="${L('붓 굵기', 'Brush size')}"><input type="range" data-fx="brush" min="1" max="30" step="1" value="${H.st().fxBrush || 6}"></label>
        <button class="fx-s" data-fx="cleartm" title="${L('지운 곳 모두 되살리기', 'Restore all erased parts')}"${ef.tm?.length ? '' : ' disabled'}>↺</button></div>
      <div class="fx-sub">${L('움직임', 'Motion')}</div>
      <div class="fx-row"><label class="fx-ck" title="${L('움직이는 쪽 반대로 옅은 잔상을 늘어놓아 빠르게 움직이는 느낌을 줍니다', 'Trailing afterimages for a sense of speed')}"><input type="checkbox" data-fx="tron"${ef.tr ? ' checked' : ''}> ${L('잔상', 'Trail')}</label>
        <label class="fx-ck" title="${L('잔상을 흐리게', 'Blur the trail')}"><input type="checkbox" data-fx="trb"${t.b ? ' checked' : ''}${ef.tr ? '' : ' disabled'}> ${L('흐림', 'Blur')}</label></div>
      ${ef.tr ? `<div class="fx-row"><label class="fx-sl" title="${L('움직이는 방향 (0° = 오른쪽)', 'Direction of motion (0° = right)')}">${L('방향', 'Dir.')} <input type="range" data-fx="tra" min="-180" max="180" step="5" value="${t.a ?? 0}"><em>${t.a ?? 0}°</em></label></div>
      <div class="fx-row"><label class="fx-sl" title="${L('잔상 길이 (글자 크기에 대한 %)', 'Trail length (% of text size)')}">${L('길이', 'Length')} <input type="range" data-fx="trd" min="10" max="300" step="5" value="${t.d ?? 80}"><em>${t.d ?? 80}%</em></label></div>
      <div class="fx-row"><label class="fx-sl" title="${L('잔상 개수', 'Number of afterimages')}">${L('개수', 'Count')} <input type="range" data-fx="trn" min="1" max="10" step="1" value="${t.n ?? 4}"><em>${t.n ?? 4}</em></label></div>` : ''}
      <div class="fx-row"><label class="fx-sl" title="${L('글자마다 조금씩 어긋나고 기울어 떨리거나 들썩이는 느낌', 'Each character shifts and tilts a little — shaking, bouncy lettering')}">${L('흔들림', 'Jitter')} <input type="range" data-fx="jt" min="0" max="100" step="1" value="${ef.jt || 0}"><em>${ef.jt || 0}</em></label>
        <button class="fx-s" data-fx="seed" title="${L('흔들림 모양 다시 뽑기', 'Shuffle jitter')}"${ef.jt ? '' : ' disabled'}>🎲</button></div>
      <div class="fx-row end"><button class="fx-s wide" data-fx="clear"${on ? '' : ' disabled'}>${L('효과 모두 없애기', 'Remove all effects')}</button></div>`;
    }
  }
  panel.innerHTML = h;
}
function setMode(m, quiet){
  mode = mode === m ? null : m;
  document.body.classList.toggle('fx-warp', mode === 'warp'); document.body.classList.toggle('fx-erase', mode === 'erase');
  if (!quiet) { H.redraw(); renderPanel(); }
}
function commitPatch(patch, label){
  const i = H.sel(); if (i < 0) return;
  const ef = { ...efNow(), ...patch }; H.commit(i, tidy(ef), label);
}
function onClick(e){
  const b = e.target.closest('[data-fx]'); if (!b || b.tagName === 'INPUT' || b.tagName === 'SELECT') return;
  const k = b.dataset.fx;
  if (k === 'tog') { open = !open; H.st().fxOpen = open; H.save(); return renderPanel(); }
  if (k === 'warp' || k === 'erase') return setMode(k);
  if (k === 'done') return setMode(null);
  if (k === 'resetwp') return commitPatch({ wp: undefined, rot: 0, sk: 0, rc: undefined, tt: undefined }, L('뒤틀기 되돌리기', 'Reset warp'));
  if (k === 'cleartm') return commitPatch({ tm: undefined }, L('지운 곳 되살리기', 'Restore erased parts'));
  if (k === 'seed') return commitPatch({ sd: Math.floor(Math.random() * 1e6) }, L('흔들림 다시 뽑기', 'Shuffle jitter'));
  if (k === 'clear') { setMode(null, true); const i = H.sel(); if (i >= 0) H.commit(i, undefined, L('글자 효과 없애기', 'Remove text effects')); }
}
const live = { rot: v => ({ rot: v }), sk: v => ({ sk: v }), jt: v => ({ jt: v }), tra: v => ({ tr: { ...efNow().tr, a: v } }), trd: v => ({ tr: { ...efNow().tr, d: v } }), trn: v => ({ tr: { ...efNow().tr, n: v } }) };
function onInput(e){
  const k = e.target.dataset.fx; if (!k) return;
  if (k === 'brush') { H.st().fxBrush = +e.target.value; H.save(); return; }
  if (!live[k]) return;
  const v = +e.target.value, em = e.target.nextElementSibling; if (em) em.textContent = v + (k === 'trd' ? '%' : k === 'trn' || k === 'jt' ? '' : '°');
  const i = H.sel(), o = i >= 0 ? H.boxEl(i) : null; if (!o) return;
  const ef = { ...efNow(), ...live[k](v) }; if (k === 'jt' && !ef.sd) ef.sd = 1;
  paint(o, tidy(ef), { scale: devicePixelRatio, edit: mode === 'warp' });
}
function onChange(e){
  const k = e.target.dataset.fx; if (!k) return;
  if (live[k]) { const p = live[k](+e.target.value); if (k === 'jt' && !efNow().sd) p.sd = 1; return commitPatch(p, { rot: L('글자 회전', 'Rotate text'), sk: L('글자 기울기', 'Slant text'), jt: L('흔들림', 'Jitter') }[k] || L('잔상', 'Trail')); }
  if (k === 'tron') return commitPatch({ tr: e.target.checked ? { a: 0, d: 80, n: 4, b: 1 } : undefined }, L('잔상', 'Trail'));
  if (k === 'trb') return commitPatch({ tr: { ...efNow().tr, b: e.target.checked ? 1 : 0 } }, L('잔상 흐림', 'Trail blur'));
  if (k === 'grid') {
    // 격자 촘촘함을 바꿔도 지금 모양을 이어받는다 (옛 격자에서 쌍선형 보간)
    const ef = efNow(), n = +e.target.value, m = Math.max(2, Math.round(n * 0.75)), old = ef.wp;
    const at = (u, v) => { if (!old) return [0, 0]; const fu = u * old.n, fv = v * old.m, i = Math.min(old.n - 1, Math.floor(fu)), j = Math.min(old.m - 1, Math.floor(fv)), a = fu - i, b = fv - j, P = k => old.p[k] || [0, 0], q = (ii, jj) => P(jj * (old.n + 1) + ii); return [0, 1].map(c => (q(i, j)[c] * (1 - a) + q(i + 1, j)[c] * a) * (1 - b) + (q(i, j + 1)[c] * (1 - a) + q(i + 1, j + 1)[c] * a) * b); };
    const p = []; for (let j = 0; j <= m; j++) for (let i = 0; i <= n; i++) p.push(at(i / n, j / m).map(v => +v.toFixed(4)));
    ef.wp = { n, m, p };
    H.st().fxGrid = n; H.save();
    const i = H.sel(); if (i < 0) return;
    if (old) return H.commit(i, tidy(ef), L('격자 촘촘함', 'Mesh density'));
    H.redraw(); renderPanel();
  }
}
const css = `
#svFx{padding:0 10px 6px}
#svFx .fx-tog{display:flex;align-items:center;gap:6px;width:100%;padding:6px 2px;font-size:12px;font-weight:700;color:var(--muted,#888);background:none;text-align:left}
#svFx .fx-dot{width:7px;height:7px;border-radius:50%;background:var(--accent);display:inline-block}
#svFx .fx-note{font-size:12px;color:var(--muted,#888);padding:2px 2px 6px}
#svFx .fx-sub{font-size:11px;color:var(--muted,#888);margin:8px 2px 3px}
#svFx .fx-row{display:flex;align-items:center;gap:6px;margin:3px 0;font-size:12.5px;flex-wrap:wrap}
#svFx .fx-row.end{justify-content:flex-end;margin-top:8px}
#svFx .fx-b{height:28px;padding:0 10px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--ink);font-size:12.5px}
#svFx .fx-b.on{background:var(--accent);border-color:var(--accent);color:#fff}
#svFx .fx-s{height:26px;min-width:26px;padding:0 6px;border-radius:7px;border:1px solid var(--line);background:var(--card);color:var(--ink)}
#svFx .fx-s.wide{padding:0 10px;font-size:12px}
#svFx .fx-s:disabled{opacity:.4}
#svFx select{height:26px;border:1px solid var(--line);border-radius:7px;background:var(--card);color:var(--ink);font-size:12px}
#svFx .fx-sl{display:flex;align-items:center;gap:6px;flex:1}
#svFx .fx-sl input{flex:1;min-width:60px}
#svFx .fx-sl.sm{flex:1}
#svFx .fx-sl em{font-style:normal;font-size:11px;min-width:32px;text-align:right;color:var(--muted,#888);font-variant-numeric:tabular-nums}
#svFx .fx-ck{display:flex;align-items:center;gap:4px}
#scanView .sv-ov.fxon .tp-txt{opacity:0}
#scanView .sv-efw{position:absolute;pointer-events:none;z-index:3}
#scanView .sv-efw .sv-efc{display:block}
#scanView .sv-rot{position:absolute;left:50%;top:-40px;transform:translateX(-50%);transform-origin:50% calc(100% + 18px);width:46px;height:22px;display:flex;align-items:center;justify-content:space-between;padding:0 3px;box-sizing:border-box;border:1.5px solid #1e88e5;border-bottom:none;border-radius:24px 24px 0 0;background:rgba(255,255,255,.85);color:#1e88e5;font:700 11px/1 sans-serif;font-style:normal;cursor:grab;z-index:6;user-select:none}
#scanView .sv-rot::after{content:'';position:absolute;left:50%;top:100%;width:1px;height:18px;background:#1e88e5}
#scanView .sv-rot:active{cursor:grabbing}
#scanView .sv-mesh{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}
#scanView .sv-mesh .ln{fill:none;stroke:rgba(30,136,229,.85);stroke-width:1}
#scanView .sv-mesh .pt{fill:#fff;stroke:rgba(30,136,229,1);stroke-width:1.2}
#scanView .sv-mesh .ctr circle{fill:rgba(255,255,255,.7);stroke:#e53935;stroke-width:1.5}
#scanView .sv-mesh .ctr path{stroke:#e53935;stroke-width:1.5}
body.fx-warp #svStage .sv-ov.on{cursor:crosshair}
body.fx-erase #svStage{cursor:crosshair}
`;
const style = document.createElement('style'); style.textContent = css; document.head.append(style);

NS.Fx = { has, tidy, paint, down, rotateDrag, attach, renderPanel, mode: () => mode, setMode: m => setMode(m) };
})();
