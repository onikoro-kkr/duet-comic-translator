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
const isDone = e => (e.pages > 0 && (e.fin || 0) >= e.pages) || (e.total > 0 && left(e) === 0 && !e.todo);
// 화 진행률: 말풍선이 없으면(이미 번역된 그림 등) ✔ 끝냄 표시한 쪽 수로
const pctE = e => e.total ? pctOf(e.total, left(e)) : pctOf(e.pages || 0, (e.pages || 0) - (e.fin || 0));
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
  homeEl = el;
  if (!el || !api()) return;
  el.classList.add('lb');
  sel?.set.clear();                                              // 다시 그리면 고르기는 풀린다
  const { series, list, others, shorts } = groups();
  if (cur && !series.has(cur)) cur = null;
  el.closest('.home')?.classList.toggle('lb-in', !!cur);
  if (inTrash) return renderTrash(el);
  if (curEp && !cur) { const e = entry(curEp); if (e) return renderEp(el, e); curEp = null; }   // 분류 안 됨·단편의 쪽 보기
  if (cur) {
    const eps = series.get(cur), e = curEp && eps.find(x => x.id === curEp);
    if (e) return renderEp(el, e); curEp = null;
    return renderSeries(el, cur, eps);
  }
  let h = `<div class="recent-h"><span>${L('만화 서재', 'Comic library')}</span><span class="lb-hb"><span style="font-weight:500">${list.length}${L('개 작품', ' series')}</span>
    <button class="btn line lb-sm" data-lb="import">＋ ${L('새 화 가져오기', 'Add an episode')}</button><button class="btn line lb-sm" data-lb="newSeries" title="${esc(L('빈 작품 폴더를 먼저 만들어 둡니다', 'Create an empty series folder'))}">＋ ${L('새 작품', 'New series')}</button><button class="btn line lb-sm" data-lb="importShort">＋ ${L('단편 가져오기', 'Add a one-shot')}</button><button class="btn ghost lb-sm" data-lb="trash" data-drop="trash" title="${esc(L('지운 화·뺀 쪽을 되살리거나 완전히 지웁니다 (여기로 끌어다 놓아도 됩니다)', 'Restore or permanently delete removed items (you can drop items here)'))}">🗑 ${L('휴지통', 'Trash')}<span class="lb-tc">${trashCount ? ` ${trashCount}` : ''}</span></button></span></div>`;
  if (!list.length) h += `<div class="lb-empty">${L('PDF나 그림을 넣으면 작품 폴더 → 화 폴더로 정리됩니다. 위 상자에 끌어다 놓거나 ‘새 화 가져오기’를 누르세요.', 'Drop a PDF or images above (or press “Add an episode”); they are filed as series → episode folders.')}</div>`;
  else h += `<div class="lb-grid">${list.map(([name, eps]) => {
    const s = sumOf(eps), nd = eps.filter(isDone).length, up = doneUpTo(eps), p = pctOf(s.total, s.c[0]);
    return `<button class="lb-card" data-lb="series" data-s="${esc(name)}" data-drop="series">
      <div class="lb-cv">${eps[0]?.cover ? `<img data-cover="${esc(eps[0].cover)}" alt="" draggable="false">` : ''}<span class="lb-fold">📁</span>${isFin(name) ? `<span class="lb-finb">${L('완결', 'Complete')}</span>` : ''}</div>
      <div class="lb-t">${esc(name)}</div>
      <div class="lb-s">${!eps.length ? L('아직 화가 없습니다', 'No episodes yet') : up ? L(`${esc(eps[up - 1].ep || up + '화')}까지 완료`, `Done through ${esc(eps[up - 1].ep || up)}`) : L('번역 중', 'In progress')} · ${L('완료', 'Done')} ${nd} / ${eps.length}${L('화', ' eps')}</div>
      <div class="lb-pr">${bar(s.c, s.total)}<b>${p}%</b></div></button>`;
  }).join('')}</div>`;
  const anyDrag = others.length || shorts.length;
  if (shorts.length || anyDrag) {
    const s = sumOf(shorts), nd = shorts.filter(isDone).length;
    h += `<div class="recent-h lb-drop-h" data-drop="short" data-sec="short"><span>${L('단편 만화', 'One-shots')}</span><span style="font-weight:500">${L(`${shorts.length}편 · 완료 ${nd}편 · 전체 ${pctOf(s.total, s.c[0])}%`, `${shorts.length} · ${nd} done · ${pctOf(s.total, s.c[0])}%`)}</span></div>
      <div class="lb-rows" data-drop="short">${shorts.length ? shorts.map(rowHTML).join('') : `<div class="lb-empty lb-sm-empty">${L('여기로 끌어다 놓으면 단편 만화가 됩니다', 'Drop here to make it a one-shot')}</div>`}</div>`;
  }
  if (anyDrag) {
    h += `<div class="recent-h lb-drop-h" data-drop="none" data-sec="none"><span>${L('분류 안 된 만화', 'Unsorted')}</span><span style="font-weight:500">${others.length}${L('개', '')} · ${L('작품 카드나 화 폴더 위로 끌어다 놓아 넣으세요', 'drag onto a series card or episode folder')}</span></div>
      <div class="lb-rows" data-drop="none">${others.length ? others.slice(0, 30).map(rowHTML).join('') : `<div class="lb-empty lb-sm-empty">${L('비어 있습니다', 'Empty')}</div>`}</div>`;
  }
  el.innerHTML = h;
  bind(el); loadThumbs(el);
  if (trashCount == null && api().Native?.libTrashList && libDir()) api().Native.libTrashList(libDir()).then(l => { trashCount = l.length; const t = el.querySelector('.lb-tc'); if (t) t.textContent = trashCount ? ' ' + trashCount : ''; }).catch(() => {});
}
function renderSeries(el, name, eps){
  const s = sumOf(eps), nd = eps.filter(isDone).length, up = doneUpTo(eps), p = pctOf(s.total, s.c[0]);
  el.innerHTML = `<div class="lb-head">
      <button class="btn ghost lb-sm" data-lb="back">← ${L('서재', 'Library')}</button>
      <span class="lb-crumb"><button class="lb-cb" data-lb="crumb" data-to="home">${L('서재', 'Library')}</button> <span class="lb-dim">›</span> 📁 <b>${esc(name)}</b></span>
      <button class="btn ghost lb-sm" data-lb="renameSeries" title="${esc(L('작품 이름 바꾸기', 'Rename series'))}">✎</button>
      ${eps.length ? '' : `<button class="btn ghost lb-sm" data-lb="dropSeries" title="${esc(L('빈 작품 지우기', 'Remove the empty series'))}">🗑</button>`}
      <span style="flex:1"></span>
      <label class="lb-fin${isFin(name) ? ' on' : ''}" title="${esc(L('체크하면 완결 작품이 되어 실수로라도 화·쪽을 더 넣을 수 없습니다. 풀면 다시 넣을 수 있습니다.', 'Tick to mark the series complete: nothing more can be added until you untick it.'))}"><input type="checkbox" data-fin="${esc(name)}"${isFin(name) ? ' checked' : ''}> ✓ ${L('완결', 'Complete')}</label>
      ${isFin(name) ? '' : `<button class="btn primary lb-sm" data-lb="import" data-s="${esc(name)}">＋ ${L('새 화 추가', 'Add episode')}</button>`}</div>
    ${eps.length ? `<div class="lb-sum"><span>${up ? L(`<b>${esc(eps[up - 1].ep || up)}</b>까지 완료`, `Done through <b>${esc(eps[up - 1].ep || up)}</b>`) : L('아직 끝난 화가 없습니다', 'No finished episode yet')} · ${L('완료', 'Done')} <b>${nd}</b> / ${eps.length}${L('화', ' eps')} · ${L('전체', 'Total')} <b>${p}%</b></span>${bar(s.c, s.total)}</div>
    <div class="lb-grid">${eps.map(e => {
      const pe = pctE(e), done = isDone(e);
      return `<div class="lb-card lb-epc${done ? ' done' : ''}" data-id="${esc(e.id)}" data-lb="ep" role="button" tabindex="0" draggable="true" data-drag="${esc(e.id)}" data-selk="${esc(e.id)}" data-drop="ep">
        <div class="lb-cv">${e.cover ? `<img data-cover="${esc(e.cover)}" alt="" draggable="false">` : ''}<span class="lb-fold">📁</span>${done ? `<span class="lb-done">✓</span>` : ''}</div>
        <div class="lb-t">${esc(e.ep || e.title)}</div>
        <div class="lb-s">${e.pages || 0}${L('쪽', ' p')} · ${e.total}${L('개 말풍선', ' bubbles')}${e.fin ? ` · ✔ ${e.fin}${L('쪽 끝냄', ' finished')}` : ''}</div>
        <div class="lb-pr">${bar(e.counts, e.total)}<b>${pe}%</b></div>
        <button class="btn ghost lb-sm lb-more" data-lb="more" title="${esc(L('더 보기', 'More'))}">⋯</button></div>`;
    }).join('')}</div>`
    : `<div class="lb-empty">${L('아직 화 폴더가 없습니다. ‘＋ 새 화 추가’로 PDF·그림·압축 파일을 넣거나, 아래 ‘분류 안 된 만화’를 여기로 끌어 놓으세요.', 'No episode folders yet. Use “＋ Add episode”, or drag an unsorted item here.')}</div>`}
    ${isFin(name) ? `<div class="lb-finnote">✓ ${L('완결된 작품입니다 — 화·쪽을 더 넣으려면 위의 ‘완결’ 체크를 푸세요.', 'This series is complete — untick “Complete” above to add more.')}</div>` : `<div class="lb-newep" data-drop="newep" data-s="${esc(name)}">＋ ${L(`여기에 놓으면 새 화(${esc(nextEp(name))})가 됩니다`, `Drop here for a new episode (${esc(nextEp(name))})`)}</div>`}
    ${(() => { const o = groups().others; return o.length ? `<div class="recent-h lb-drop-h" data-drop="none"><span>${L('분류 안 된 만화', 'Unsorted')}</span><span style="font-weight:500">${L('화 폴더 위에 놓으면 그 화 뒤에 이어 붙고, 위 칸에 놓으면 새 화가 됩니다', 'drop on an episode to append, or above for a new episode')}</span></div><div class="lb-rows" data-drop="none">${o.slice(0, 30).map(rowHTML).join('')}</div>` : ''; })()}`;
  bind(el); loadThumbs(el);
}
// 화 폴더 안: 쪽 그림들 (쪽마다 말풍선·번역 진행)
async function renderEp(el, e){
  const pe = pctE(e);
  el.innerHTML = `<div class="lb-head">
      <button class="btn ghost lb-sm" data-lb="upEp">← ${esc(e.series || L('서재', 'Library'))}</button>
      <span class="lb-crumb"><button class="lb-cb" data-lb="crumb" data-to="home">${L('서재', 'Library')}</button> <span class="lb-dim">›</span> ${e.series ? `<button class="lb-cb" data-lb="crumb" data-to="series" data-s="${esc(e.series)}">${esc(e.series)}</button>` : e.oneshot ? `<button class="lb-cb" data-lb="crumb" data-to="short">${L('단편', 'One-shots')}</button>` : `<button class="lb-cb" data-lb="crumb" data-to="none">${L('분류 안 됨', 'Unsorted')}</button>`} <span class="lb-dim">›</span> 📁 <b>${esc(e.ep || e.title)}</b></span>
      <span style="flex:1"></span>

      ${isFin(e.series) ? `<span class="lb-finb lb-finb-in">✓ ${L('완결', 'Complete')}</span>` : `<button class="btn line lb-sm" data-lb="addPages" title="${esc(L('이 화 뒤에 쪽(그림)을 이어 붙입니다', 'Append pages to this episode'))}">＋ ${L('쪽 추가', 'Add pages')}</button>`}
      <button class="btn line lb-sm" data-lb="zip">ZIP</button><button class="btn line lb-sm" data-lb="pdf">PDF</button>
      <button class="btn ghost lb-sm" data-lb="more">⋯</button>
      <button class="btn primary lb-sm" data-lb="open">${L('번역하기', 'Translate')}</button></div>
    <div class="lb-tools" data-id="${esc(e.id)}">
      ${e.todo ? `<button class="btn line lb-sm" data-lb="ocr" title="${esc(L('아직 글자를 읽지 않은 쪽을 읽습니다 (그림을 넣으면 보통 저절로 읽습니다)', 'Read the pages not read yet'))}">🔍 ${L(`안 읽은 ${e.todo}쪽 읽기`, `Read ${e.todo} pages`)}</button>` : ''}
      <button class="btn line lb-sm" data-lb="copySrc" title="${esc(L('이 화의 원문을 [쪽-번호] 를 붙여 한꺼번에 복사합니다 (고른 쪽이 있으면 그 쪽만)', 'Copy all source text with [page-number] tags'))}">📋 ${L('원문 복사', 'Copy source')}</button>
      <button class="btn line lb-sm" data-lb="pasteTr" title="${esc(L('[쪽-번호] 가 붙은 번역을 붙여 넣으면 같은 번호의 말풍선에 들어갑니다', 'Paste translations tagged [page-number] into the matching bubbles'))}">📥 ${L('번역 붙여넣기', 'Paste translation')}</button>
      <button class="btn line lb-sm" data-lb="eraseTx" title="${esc(L('고른 쪽(없으면 전체)의 원래 대사만 지우고 지운 화면을 바로 보여 줍니다. 번역은 넣지 않습니다.', 'Erase only the original dialogue on the selected pages (or all). Nothing is placed.'))}">🧽 ${L('대사 지우기', 'Erase dialogue')}</button>
      <button class="btn line lb-sm" data-lb="aiTr" title="${esc(L('고른 쪽(없으면 전체)의 대사를 지우고 AI로 번역해 말풍선 자리에 넣습니다 (글자 인식이 안 됐으면 먼저 읽습니다)', 'Erase, AI-translate and place the dialogue on the selected pages (or all)'))}">✨ ${L('AI 번역해서 넣기', 'AI translate & place')}</button>
      <span class="lb-dim lb-hint">${L('Ctrl+클릭이나 빈 곳에서 끌어서 쪽을 고르면 고른 쪽만 · 그다음 각 쪽을 열어 다듬기', 'Select pages (Ctrl+click or drag a box) to limit to them')}</span></div>
    <div class="lb-sum"><span>${e.pages || 0}${L('쪽', ' pages')}${e.todo ? ` · <b style="color:var(--amber)">${NS._ocrBusy?.(e.id) ? L(`글자 읽는 중 · 남은 ${e.todo}쪽`, `reading · ${e.todo} left`) : L(`인식 전 ${e.todo}쪽`, `${e.todo} not read`)}</b>` : ''} · ${e.total}${L('개 말풍선', ' bubbles')} · ${L('번역', 'Translated')} <b>${pe}%</b>${isDone(e) ? ` · <b style="color:var(--teal)">✓ ${L('완료', 'Done')}</b>` : ''}</span>${bar(e.counts, e.total)}</div>
    <div class="lb-pgv" id="lbPgv" data-id="${esc(e.id)}"><div class="lb-empty">${L('쪽 그림을 읽는 중…', 'Loading pages…')}</div></div>`;
  el.querySelector('.lb-head').dataset.id = e.id;
  bind(el);
  let p = null; try { p = await api().readEntry(e.id); } catch {}
  if (curEp !== e.id || !el.querySelector('#lbPgv')) return;
  const files = p?.scan?.files || [], L0 = p?.scan?.L || [], per = new Map();
  for (const x of p?.segs || []) { const pg = x.ln && L0[x.ln[0]]?.[0]; if (!pg) continue; const c = per.get(pg) || [0, 0]; c[0]++; if ((x.t || '').trim()) c[1]++; per.set(pg, c); }
  const done = p?.scan?.done, fin = p?.scan?.fin || [], er = p?.scan?.er || [];
  $('#lbPgv', el).innerHTML = files.length ? `<div class="lb-pgs lb-pgs-v">${files.map((f, i) => {
    const c = per.get(i + 1) || [0, 0], w = c[0] ? c[1] / c[0] * 100 : 100;
    if (fin[i]) return `<button class="lb-pg lb-pgfin" data-lb="openPg" data-pg="${i + 1}" data-selk="${i + 1}" draggable="true" title="${esc(L('✔ 끝냄 — 다 된 쪽 (오른쪽 클릭으로 풀기)', '✔ Finished — right-click to unmark'))}"><div class="lb-pi"><img data-cover="${esc(f)}" alt="" draggable="false"><span class="lb-pgfb">✔ ${L('끝냄', 'Finished')}</span></div>
      <span><b title="${esc(f.split(/[\\/]/).pop())}">${esc(f.split(/[\\/]/).pop().replace(/\.[^.]+$/, ''))}</b> <small>✔ ${L('끝냄', 'finished')}</small></span>
      <div class="lb-bar lb-pgbar"><span style="width:100%;background:var(--teal)"></span></div></button>`;
    return `<button class="lb-pg${er[i] === 1 ? ' lb-pger' : ''}" data-lb="openPg" data-pg="${i + 1}" data-selk="${i + 1}" draggable="true" title="${esc(L('클릭: 뷰어에서 열기 · 끌기: 순서 바꾸기 · 오른쪽 클릭: 이름·번호 바꾸기', 'Click: open · Drag: reorder · Right-click: rename / renumber'))}"><div class="lb-pi"><img data-cover="${esc(f)}" alt="" draggable="false">${er[i] === 1 ? `<span class="lb-pgeb">🧽 ${L('지움', 'Erased')}</span>` : ''}</div>
      <span><b title="${esc(f.split(/[\\/]/).pop())}">${esc(f.split(/[\\/]/).pop().replace(/\.[^.]+$/, ''))}</b> <small>${done && !done[i] ? `<i class="lb-tag none">${NS._ocrBusy?.(e.id) ? L('인식 중…', 'reading…') : L('인식 전', 'not read')}</i>` : c[0] ? L(`말풍선 ${c[0]} · 번역 ${c[1]}`, `${c[1]}/${c[0]}`) : L('말풍선 없음', 'no bubbles')}</small></span>
      <div class="lb-bar lb-pgbar"><span style="width:${done && !done[i] ? 0 : w.toFixed(1)}%;background:${c[0] && c[1] < c[0] ? 'var(--amber)' : 'var(--teal)'}"></span></div></button>`;
  }).join('')}</div>` : `<div class="lb-empty">${L('쪽 그림이 없습니다.', 'No pages.')}</div>`;
  loadThumbs(el);
  pageGrid(el, e, files.length);
}
// ✔ 끝냄: 다른 곳에서 다 만든 쪽 등 — 번역 진행과 상관없이 다 된 쪽으로 센다 (scan.fin[쪽])
async function setFinPages(id, pgs, on){
  const A = api(), p = await A.readEntry(id); if (!p?.scan?.files) return;
  const n = p.scan.files.length, fin = Array.from({ length: n }, (_, k) => !!p.scan.fin?.[k]);
  for (const pg of pgs) if (pg >= 1 && pg <= n) fin[pg - 1] = !!on;
  const pr = A.state().proj, isOpen = pr?.id === id && pr.scan;
  if (isOpen) {                                                    // 열려 있는 화: 그 값만 바꾼다 — 되돌리기(Ctrl+Z)로 끝냄 표시를 되돌린다
    const old = pr.scan.fin ? pr.scan.fin.slice() : undefined;
    const put = v => { if (pr.scan) pr.scan.fin = v; NS.Viewer?.syncFin?.(); };
    A.commit(on ? L('끝냄 표시', 'Mark finished') : L('끝냄 풀기', 'Unmark finished'), tx => tx.fn(() => put(fin), () => put(old)));
  }
  else await A.updateEntry(id, { scan: { ...p.scan, fin } });
  A.toast(on ? L(`${pgs.length}쪽을 ✔ 끝냄으로 표시했습니다.`, `Marked ${pgs.length} page(s) finished.`) : L(`${pgs.length}쪽의 끝냄 표시를 풀었습니다.`, `Unmarked ${pgs.length} page(s).`), 'ok');
  if (!NS.Viewer?.isOpen?.()) redrawEp(); NS.Viewer?.syncFin?.();
  return fin;
}
// 🧽 대사 지우기: 고른 쪽의 원래 대사만 지운다 (scan.er[쪽] = 1 지움 · 0 되살림). 글자 인식이 안 된 쪽은 먼저 읽는다
// 번역은 넣지 않는다 — 직접 쓰거나 ‘AI 번역해서 넣기’로
async function setErasePages(id, pgs, on, quiet){
  const A = api(); let p = await A.readEntry(id); if (!p?.scan?.files) return;
  if (on) {
    const undone = pgs.filter(pg => p.scan.done && p.scan.done[pg - 1] === false);
    if (undone.length) { if (!quiet) A.toast(L('글자를 읽은 뒤 지웁니다…', 'Reading the text first…'), 'ok', 3000); if (!await NS._autoOcr(id, undone)) return; }
  }
  const pr = A.state().proj, isOpen = pr?.id === id && pr.scan, sc = isOpen ? pr.scan : (await A.readEntry(id)).scan;
  const n = sc.files.length, er = Array.from({ length: n }, (_, k) => { const v = sc.er?.[k]; return v === 1 || v === 0 ? v : null; });
  for (const pg of pgs) if (pg >= 1 && pg <= n) er[pg - 1] = on ? 1 : 0;
  if (isOpen) {                                                    // 열려 있는 화: 되돌리기(Ctrl+Z)로 되돌린다
    const old = sc.er ? sc.er.slice() : undefined;
    const put = v => { if (pr.scan) { if (v) pr.scan.er = v; else delete pr.scan.er; } NS.Viewer?.syncErase?.(); };
    A.commit(on ? L('대사 지우기', 'Erase dialogue') : L('대사 되살리기', 'Restore dialogue'), tx => tx.fn(() => put(er), () => put(old)));
  }
  else await A.updateEntry(id, { scan: { ...sc, er } });
  if (!quiet) A.toast(on ? L(`${pgs.length}쪽의 대사를 지웠습니다. 번역은 직접 쓰거나 ‘AI 번역해서 넣기’를 누르세요.`, `Erased the dialogue on ${pgs.length} page(s).`) : L(`${pgs.length}쪽의 대사를 되살렸습니다.`, `Restored the dialogue on ${pgs.length} page(s).`), 'ok', 5000);
  if (on && !quiet) {                                               // 지운 화면을 바로 보여 준다
    const first = pgs.filter(pg => pg >= 1 && pg <= n).sort((a, b) => a - b)[0];
    if (first) { if (!NS.Viewer?.isOpen?.() || A.state().proj?.id !== id) await openEp(id); if (A.state().proj?.id === id && NS.Viewer?._state?.().page !== first) NS.Viewer?.reload?.(first); }
  }
  else if (!NS.Viewer?.isOpen?.()) redrawEp();
  return er;
}
// ✨ AI 번역해서 넣기: (인식 전이면 읽고) 대사를 지우고, 아직 번역 안 한 말풍선을 AI로 번역해 그 자리에 얹는다
async function aiPut(id, pgs){
  const A = api(); let p = await A.readEntry(id); if (!p?.scan) return;
  const undone = pgs.filter(pg => p.scan.done && p.scan.done[pg - 1] === false);
  if (undone.length && !await NS._autoOcr(id, undone)) return;
  if (A.state().proj?.id !== id) await A.openLib(id);
  p = A.state().proj; if (p?.id !== id) return;
  await setErasePages(id, pgs, true, true);
  NS.Viewer?.overlayOn?.();
  const want = new Set(pgs), L0 = p.scan.L;
  const idx = p.segs.map((x, i) => (x.ln && want.has(L0[x.ln[0]]?.[0]) && !x.st && (x.s || '').trim() ? i : -1)).filter(i => i >= 0);
  if (!NS.Viewer?.isOpen?.() || NS.Viewer._state().page !== pgs[0]) NS.Viewer?.isOpen?.() ? NS.Viewer.reload(pgs[0]) : (NS.Viewer?.show(), NS.Viewer?.reload?.(pgs[0]));
  if (!idx.length) return A.toast(L('대사를 지웠습니다. 번역할 말풍선은 없습니다 (이미 번역됐거나 글자를 찾지 못했습니다).', 'Erased. Nothing left to translate on those pages.'), 'ok', 6000);
  A.translate(idx);
}
// ---------- 화 폴더 안 쪽 정리: 오른쪽 클릭 메뉴 · 끌어서 순서 바꾸기 ----------
function pageGrid(el, e, n){
  const g = el.querySelector('#lbPgv .lb-pgs'); if (!g) return;
  const at = b => +b.dataset.pg - 1;
  g.addEventListener('contextmenu', ev => {
    const b = ev.target.closest('.lb-pg'); if (!b) return;
    ev.preventDefault();
    const i = at(b), N = api().Native, order = [...Array(n).keys()];
    // 여러 쪽을 고른 채 오른쪽 클릭: 한꺼번에
    if (sel?.has(String(i + 1)) && sel.size() > 1) {
      const grp = sel.keys().map(k => +k - 1), m = grp.length, at0 = { getBoundingClientRect: () => ({ right: ev.clientX + 1, bottom: ev.clientY, left: ev.clientX, top: ev.clientY }) };
      return popMenu(at0, [
        [L(`고른 ${m}쪽 다시 인식`, `Re-read ${m} pages`), () => { sel.clear(); NS._ocrPages(e.id, grp.map(k => k + 1)); }],
        [L(`고른 ${m}쪽 🧽 대사 지우기`, `Erase dialogue on ${m} pages`), () => { sel.clear(); setErasePages(e.id, grp.map(k => k + 1), true); }],
        [L(`고른 ${m}쪽 ✨ AI 번역해서 넣기`, `AI translate & place on ${m} pages`), () => aiTranslate(e.id)],
        [L(`고른 ${m}쪽 대사 되살리기`, `Restore dialogue on ${m} pages`), () => { sel.clear(); setErasePages(e.id, grp.map(k => k + 1), false); }],
        [L(`고른 ${m}쪽 ✔ 끝냄으로`, `Mark ${m} pages finished`), () => { sel.clear(); setFinPages(e.id, grp.map(k => k + 1), true); }],
        [L(`고른 ${m}쪽 끝냄 풀기`, `Unmark ${m} pages`), () => { sel.clear(); setFinPages(e.id, grp.map(k => k + 1), false); }],
        [L(`고른 ${m}쪽 맨 앞으로`, `Move ${m} pages to the front`), () => { sel.clear(); rewritePages(e.id, moveBlock(n, grp, 0)); }],
        [L(`고른 ${m}쪽 맨 뒤로`, `Move ${m} pages to the end`), () => { sel.clear(); rewritePages(e.id, moveBlock(n, grp, n)); }],
        [L('고르기 풀기', 'Clear selection'), () => sel.clear()],
        [L(`고른 ${m}쪽 휴지통으로 (Delete)`, `Move ${m} pages to the trash`), () => removePages(grp.map(k => k + 1)), true],
      ]);
    }
    sel?.clear();
    const move = to => { const o = order.slice(); o.splice(i, 1); o.splice(Math.max(0, Math.min(n - 1, to)), 0, i); return rewritePages(e.id, o); };
    const isFinPg = b.classList.contains('lb-pgfin');
    const items = [
      [isFinPg ? L('✔ 끝냄 풀기', 'Unmark finished') : L('✔ 끝냄 (다 된 쪽으로)', 'Mark finished'), () => setFinPages(e.id, [i + 1], !isFinPg)],
      [L('이 쪽 다시 인식', 'Re-read this page'), () => NS._ocrPages(e.id, [i + 1])],
      b.classList.contains('lb-pger') ? [L('↺ 이 쪽 대사 되살리기', 'Restore dialogue on this page'), () => setErasePages(e.id, [i + 1], false)] : [L('🧽 이 쪽 대사 지우기', 'Erase dialogue on this page'), () => setErasePages(e.id, [i + 1], true)],
      [L('✨ 이 쪽 AI 번역해서 넣기', 'AI translate & place on this page'), () => aiPut(e.id, [i + 1])],
      [L('이름(번호) 바꾸기…', 'Rename / renumber…'), () => renamePage(e, i, n)],
      ...(i > 0 ? [[L('맨 앞으로', 'Move to first'), () => move(0)], [L('한 칸 앞으로', 'Move earlier'), () => move(i - 1)]] : []),
      ...(i < n - 1 ? [[L('한 칸 뒤로', 'Move later'), () => move(i + 1)], [L('맨 뒤로', 'Move to last'), () => move(n - 1)]] : []),
      [L('이 쪽 뷰어에서 열기', 'Open in the viewer'), () => b.click()],
      ...(N ? [[L('파일 위치 보기', 'Show the file'), async () => { const p = await api().readEntry(e.id); const f = p?.scan?.files?.[i]; if (f) N.showInFolder(f); }]] : []),
      ...(n > 1 ? [[L('이 쪽 휴지통으로 (Delete)', 'Move this page to the trash (Delete)'), () => trashPages(e.id, [i + 1]), true]] : []),
    ];
    const r = { getBoundingClientRect: () => ({ right: ev.clientX + 1, bottom: ev.clientY, left: ev.clientX, top: ev.clientY }) };
    popMenu(r, items);
  });
  let from = null, grp = [];
  const unmark = () => g.querySelectorAll('.mark-l, .mark-r').forEach(x => x.classList.remove('mark-l', 'mark-r'));
  g.addEventListener('dragstart', ev => { const b = ev.target.closest('.lb-pg'); if (!b) return; from = at(b); grp = sel?.has(String(from + 1)) && sel.size() > 1 ? sel.keys().map(k => +k - 1) : [from]; ev.stopPropagation(); g.querySelectorAll('.lb-pg').forEach(x => { if (grp.includes(at(x))) x.classList.add('lb-dragging'); }); ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('application/x-duet-pg', String(from)); b.classList.add('lb-dragging'); });
  g.addEventListener('dragend', () => { from = null; unmark(); g.querySelectorAll('.lb-dragging').forEach(x => x.classList.remove('lb-dragging')); });
  g.addEventListener('dragover', ev => {
    if (from == null) return; ev.preventDefault(); ev.stopPropagation(); unmark();
    const b = ev.target.closest('.lb-pg'); if (!b || grp.includes(at(b))) return;
    const r = b.getBoundingClientRect(); b.classList.add(ev.clientX < r.left + r.width / 2 ? 'mark-l' : 'mark-r');
  });
  g.addEventListener('drop', ev => {
    if (from == null) return; ev.preventDefault(); ev.stopPropagation();
    const b = ev.target.closest('.lb-pg'), f = from; from = null; unmark(); if (!b) return;
    if (grp.includes(at(b))) return;
    const r = b.getBoundingClientRect(), to = at(b) + (ev.clientX < r.left + r.width / 2 ? 0 : 1);
    const o = moveBlock(n, grp, to); if (o.every((v, k) => v === k)) return;
    sel?.clear(); rewritePages(e.id, o);
  });
}
// 이름 바꾸기: 숫자를 넣으면 그 번호 자리로 옮기고 전체를 001, 002… 로 다시 매긴다 · 글자를 넣으면 그 파일 이름만 바꾼다
async function renamePage(e, i, n){
  try { await ownDir(e.id); } catch (er) { return api().toast(esc(er.message), 'err'); }
  const A = api(), p = await A.readEntry(e.id), f = p?.scan?.files?.[i]; if (!f) return;
  const name = f.split(/[\\/]/).pop(), ext = /\.[^.]+$/.exec(name)?.[0] || '';
  const v = (await A.promptBox(L(`쪽 이름 바꾸기 — 숫자(1~${n})를 넣으면 그 번호 자리로 옮기고 나머지 번호를 다시 매깁니다`, `Rename page — a number (1–${n}) moves it to that position and renumbers the rest`), name.replace(/\.[^.]+$/, '')))?.trim();
  if (!v || v === name.replace(/\.[^.]+$/, '')) return;
  const num = v.normalize('NFKC').replace(/\s+/g, '');            // 전각 숫자(１９)도 번호로
  if (/^\d+$/.test(num)) {
    const to = Math.max(1, Math.min(n, +num)) - 1, o = [...Array(n).keys()];
    o.splice(i, 1); o.splice(to, 0, i);
    return rewritePages(e.id, o);
  }
  const nn = v.replace(/[\\/:*?"<>|]/g, '_') + ext;
  try {
    const [np] = await A.Native.libRenameFiles([[f, nn]]);
    const files = p.scan.files.slice(); files[i] = np;
    const names = (p.scan.names || []).slice(); names[i] = nn;
    thumbs.clear();
    NS.Viewer?.dropSrc?.(e.id);
    await A.updateEntry(e.id, { scan: { ...p.scan, files, names } });
    A.toast(L(`이름을 <b>${esc(nn)}</b>(으)로 바꿨습니다.`, `Renamed to <b>${esc(nn)}</b>.`), 'ok');
  } catch (er) { A.toast(L('이름을 바꾸지 못했습니다: ', 'Could not rename: ') + esc(er.message), 'err', 7000); }
  redrawEp();
}
// 쪽 순서 다시 짜기: o = 새 순서대로 늘어놓은 예전 쪽 번호(0부터). 빠진 쪽은 지운다.
// 파일 이름은 001, 002…로 다시 매기고, 말풍선·글자 칸·그림 레이어·지운 그림 보관 열쇠도 함께 옮긴다
async function rewritePages(id, o, msg){
  try { await ownDir(id); } catch (er) { return api().toast(esc(er.message), 'err'); }
  const A = api(), N = A.Native, p = await A.readEntry(id), sc = p?.scan;
  if (!sc || sc.kind !== 'img' || !N?.libRenameFiles) return A.toast(L('그림으로 만든 만화 화에서만 쪽 순서를 바꿀 수 있습니다.', 'Only comic episodes made from images can be reordered.'), 'err');
  const n0 = sc.files.length, neu = new Map(o.map((old, k) => [old, k]));   // 예전 쪽(0부터) → 새 쪽(0부터)
  const dropped = [...Array(n0).keys()].filter(k => !neu.has(k));
  try {
    for (const k of dropped) if (inLib(sc.files[k])) await N.libTrash(sc.files[k]).catch(() => {});
    const want = o.map((old, k) => String(k + 1).padStart(3, '0') + ((/\.[^.\\/]+$/.exec(sc.files[old])?.[0]) || '.png').toLowerCase());
    const out = await N.libRenameFiles(o.map((old, k) => [sc.files[old], want[k]]));
    const files = out;
    const tok = o.map(old => sc.tok?.[old] ?? String(old + 1));
    const names = o.map(old => sc.names?.[old] || '');
    const doneArr = sc.done ? o.map(old => sc.done[old] !== false) : undefined, finArr = sc.fin ? o.map(old => !!sc.fin[old]) : undefined, erArr = sc.er ? o.map(old => (v => v === 1 || v === 0 ? v : null)(sc.er[old])) : undefined;
    const mapPg = pg => neu.has(pg - 1) ? neu.get(pg - 1) + 1 : 0;
    // 글자 칸: 빠진 쪽의 칸은 버리고 새 번호 순서로 다시 줄 세운다
    const keepL = sc.L.map((l, k) => [k, l]).filter(([, l]) => mapPg(l[0])).map(([k, l]) => [k, [mapPg(l[0]), ...l.slice(1)]]);
    keepL.sort((a, b) => a[1][0] - b[1][0] || a[0] - b[0]);
    const li = new Map(keepL.map(([k], j) => [k, j]));
    const segs = p.segs.filter(x => !x.ln || li.has(x.ln[0])).map(x => x.ln ? { ...x, ln: [li.get(x.ln[0]), li.get(x.ln[1]) ?? li.get(x.ln[0])] } : x);
    segs.sort((a, b) => (a.ln ? keepL[a.ln[0]][1][0] : 1e9) - (b.ln ? keepL[b.ln[0]][1][0] : 1e9));   // 쪽 순서대로 (같은 쪽 안은 원래 순서)
    const draw = {}; for (const [pg, d] of Object.entries(sc.draw || {})) { const q = mapPg(+pg); if (q) draw[q] = d; }
    const scan = { ...sc, files, names, tok, L: keepL.map(x => x[1]), draw, pages: [1, o.length], ...(doneArr ? { done: doneArr } : {}), ...(finArr ? { fin: finArr } : {}), ...(erArr ? { er: erArr } : {}) };
    thumbs.clear();
    NS.Viewer?.dropSrc?.(id);
    await A.updateEntry(id, { segs, scan });
    if (msg !== false) A.toast(msg || (dropped.length ? L(`${dropped.length}쪽을 뺐습니다. 번호를 다시 매겼습니다.`, `Removed ${dropped.length} page(s) and renumbered.`) : L('쪽 순서를 바꾸고 파일 이름을 001부터 다시 매겼습니다.', 'Reordered and renumbered the pages.')), 'ok', 6000);
  } catch (er) { A.toast(L('쪽 순서를 바꾸지 못했습니다: ', 'Could not reorder the pages: ') + esc(er.message), 'err', 8000); }
  redrawEp();
}
let homeEl = null;
const refreshEp = () => { if (homeEl && document.body.contains(homeEl)) renderHome(homeEl); };
const redrawEp = () => { if (homeEl && document.body.contains(homeEl)) renderHome(homeEl); else api().refreshLib?.(); };
// 고른 쪽(없으면 전체): 읽지 않은 쪽은 먼저 글자 인식 → 그 쪽들의 아직 번역 안 된 말풍선을 AI 번역 (뷰어에서 진행을 본다)
async function aiTranslate(id){
  const A = api(), p = await A.readEntry(id); if (!p?.scan) return;
  const n = p.scan.files?.length || 0, pgs = sel?.size() ? sel.keys().map(Number) : [...Array(n).keys()].map(k => k + 1);
  sel?.clear();
  return aiPut(id, pgs.sort((a, b) => a - b));
}
async function eraseSel(id){
  const A = api(), p = await A.readEntry(id); if (!p?.scan) return;
  const n = p.scan.files?.length || 0, pgs = sel?.size() ? sel.keys().map(Number) : [...Array(n).keys()].map(k => k + 1);
  sel?.clear();
  return setErasePages(id, pgs.sort((a, b) => a - b), true);
}
// ---------- 원문 한꺼번에 복사 · 번역 한꺼번에 붙여넣기 ----------
// [001-01] 원문   ← 쪽-말풍선 번호. 번역을 같은 번호로 붙여 넣으면 그 말풍선에 들어간다
const tag = (pg, k) => `[${String(pg).padStart(3, '0')}-${String(k).padStart(2, '0')}]`;
function bubbleTags(p){
  const L0 = p.scan?.L || [], per = new Map(), out = [];
  for (const x of p.segs || []) { const pg = x.ln && L0[x.ln[0]]?.[0]; if (!pg) continue; const k = (per.get(pg) || 0) + 1; per.set(pg, k); out.push({ x, pg, k, tag: tag(pg, k) }); }
  return out;
}
async function copySource(id){
  const A = api(), p = await A.readEntry(id); if (!p) return;
  const only = sel?.size() ? new Set(sel.keys().map(Number)) : null;
  const list = bubbleTags(p).filter(b => !only || only.has(b.pg));
  if (!list.length) return A.toast(L('복사할 원문이 없습니다. 글자를 아직 읽는 중이면 끝난 뒤 다시 눌러 주세요.', 'No source text yet. If pages are still being read, try again when done.'), 'err', 6000);
  const text = list.map(b => `${b.tag} ${String(b.x.s || '').replace(/\s*\n\s*/g, ' ').trim()}`).join('\n');
  await navigator.clipboard.writeText(text);
  A.toast(L(`원문 ${list.length}개를 복사했습니다. 번역기에 붙여 넣고, 번역 결과를 [쪽-번호] 를 그대로 둔 채 ‘번역 붙여넣기’에 넣으세요.`, `Copied ${list.length} lines. Keep the [page-number] tags in the translation and use “Paste translation”.`), 'ok', 8000);
}
function parseTagged(text){
  const m = new Map(); let cur = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const g = /^\s*[\[［【]\s*(\d{1,4})\s*[-－–_.]\s*(\d{1,3})\s*[\]］】]\s*[:：]?\s*(.*)$/.exec(raw);
    if (g) { cur = tag(+g[1], +g[2]); m.set(cur, g[3].trim()); }
    else if (cur && raw.trim()) m.set(cur, (m.get(cur) + '\n' + raw.trim()).trim());
  }
  return m;
}
async function pasteTranslation(id){
  const A = api();
  let clip = ''; try { clip = await navigator.clipboard.readText(); } catch {}
  const m = A.modal({
    title: L('번역 붙여넣기', 'Paste translation'),
    body: `<p style="margin:0 0 10px;color:var(--ink2);font-size:13px">${L('‘원문 복사’로 복사한 것을 번역한 결과를 붙여 넣으세요. 줄 앞의 <b>[001-01]</b> 같은 번호로 말풍선을 찾아 넣습니다. 번호가 없는 줄은 앞 말풍선에 이어집니다.', 'Paste the translated text. Lines are matched by their <b>[001-01]</b> tags.')}</p>
      <textarea class="inp" id="lbTr" style="width:100%;height:300px;font-size:13px;line-height:1.5;resize:vertical">${esc(/\[\d+-\d+\]/.test(clip) ? clip : '')}</textarea>
      <label class="chk" style="margin-top:8px"><input type="checkbox" id="lbTrOver" checked> ${L('이미 번역이 있는 말풍선도 덮어쓰기', 'Overwrite existing translations')}</label>
      <p id="lbTrInfo" style="margin:8px 0 0;font-size:12.5px;color:var(--ink3)"></p>`,
    foot: `<button class="btn line" data-close>${L('취소', 'Cancel')}</button><button class="btn primary" id="lbTrGo">${L('넣기', 'Apply')}</button>`,
    onMount: (el, close) => {
      const ta = $('#lbTr', el), info = $('#lbTrInfo', el);
      let p = null; A.readEntry(id).then(x => { p = x; upd(); });
      const upd = () => { if (!p) return; const mp = parseTagged(ta.value), tags = new Set(bubbleTags(p).map(b => b.tag)); const hit = [...mp.keys()].filter(t => tags.has(t)).length; info.textContent = L(`번호 ${mp.size}개 중 ${hit}개가 이 화의 말풍선과 맞습니다.`, `${hit} of ${mp.size} tags match bubbles in this episode.`); };
      ta.addEventListener('input', upd); ta.focus();
      $('#lbTrGo', el).onclick = async () => {
        if (!p) return;
        const mp = parseTagged(ta.value), over = $('#lbTrOver', el).checked; let n = 0;
        const segs = p.segs.slice(), byTag = new Map(bubbleTags(p).map(b => [b.tag, b.x]));
        for (const [t, v] of mp) { const x = byTag.get(t); if (!x || !v || (!over && (x.t || '').trim())) continue; segs[segs.indexOf(x)] = { ...x, t: v, st: x.st || 1 }; n++; }
        if (!n) return A.toast(L('맞는 번호가 없습니다. [001-01] 같은 번호를 지운 채 번역하지 않았는지 확인하세요.', 'No matching tags.'), 'err', 7000);
        close();
        await A.updateEntry(id, { segs });
        A.toast(L(`말풍선 ${n}개에 번역을 넣었습니다. 각 쪽을 열어 다듬으세요.`, `Filled ${n} bubbles. Open each page to polish.`), 'ok', 6000);
        refreshEp();
      };
    },
  });
  m.el?.classList?.add('lb-wide');
}
function rowHTML(e){
  const p = pctE(e), done = isDone(e);
  return `<div class="lb-row${done ? ' done' : ''}" data-id="${esc(e.id)}" draggable="true" data-drag="${esc(e.id)}" data-selk="${esc(e.id)}" title="${esc(L('끌어서 작품·화 폴더에 넣을 수 있습니다', 'Drag into a series or episode folder'))}">
    <button class="lb-th" data-lb="open" title="${esc(L('열기', 'Open'))}">${e.cover ? `<img data-cover="${esc(e.cover)}" alt="" draggable="false">` : '<span>📄</span>'}</button>
    <button class="lb-info" data-lb="open"><div class="lb-t">${e.oneshot ? `<i class="lb-tag one">${L('단편', 'One-shot')}</i> ` : ''}${esc(e.series ? (e.ep || e.title) : e.title)}${done ? ` <i class="lb-ok">✓ ${L('완료', 'Done')}</i>` : ''}</div>
      <div class="lb-s">${e.pages ? `${e.pages}${L('쪽', ' p')} · ` : ''}${e.total}${L('개 말풍선', ' bubbles')} · ${esc(api().relTime ? api().relTime(e.modified) : '')}</div>
      <div class="lb-pr">${bar(e.counts, e.total)}<b>${p}%</b></div></button>
    <div class="lb-acts">
      <button class="btn line lb-sm" data-lb="open">${L('열기', 'Open')}</button>
      <button class="btn line lb-sm" data-lb="zip" title="${esc(L('이 화를 ZIP(쪽마다 PNG)으로 저장', 'Save this episode as a ZIP of PNG pages'))}">ZIP</button>
      <button class="btn line lb-sm" data-lb="pdf" title="${esc(L('이 화를 PDF 한 개로 저장', 'Save this episode as one PDF'))}">PDF</button>
      <button class="btn ghost lb-sm" data-lb="more" title="${esc(L('더 보기', 'More'))}">⋯</button></div></div>`;
}
// ---------- 여러 개 고르기 (윈도우 탐색기처럼) ----------
// 빈 곳에서 끌면 사각형으로 고르기 · Ctrl+클릭 하나씩 더하기/빼기 · Shift+클릭 범위 · Ctrl+A 모두 · Esc 풀기
// items(): 지금 고를 수 있는 것들, keyOf(item): 열쇠
function selector(root, items, keyOf, { onChange } = {}){
  const set = new Set(); let anchor = null, suppress = false;
  const paint = () => { for (const it of items()) it.classList.toggle('lb-sel', set.has(keyOf(it))); onChange?.(set); };
  const api = { set, paint, has: k => set.has(k), size: () => set.size, keys: () => items().map(keyOf).filter(k => set.has(k)),
    clear(){ if (!set.size) return; set.clear(); paint(); }, all(){ for (const it of items()) set.add(keyOf(it)); paint(); } };
  const itemOf = t => { const it = t.closest?.('[data-selk]'); return it && root.contains(it) && items().includes(it) ? it : null; };
  root.addEventListener('click', ev => {
    if (suppress) { suppress = false; ev.preventDefault(); ev.stopPropagation(); return; }
    const it = itemOf(ev.target);
    if (!it) { if (!ev.target.closest('button, input, select, a, [data-drop], .lb-pop')) api.clear(); return; }
    if (ev.target.closest('.lb-x, [data-lb="more"]')) return;
    const k = keyOf(it);
    if (ev.ctrlKey || ev.metaKey) { set.has(k) ? set.delete(k) : set.add(k); anchor = k; }
    else if (ev.shiftKey) {
      const list = items().map(keyOf), a = Math.max(0, list.indexOf(anchor ?? k)), b = list.indexOf(k);
      set.clear(); for (let i = Math.min(a, b); i <= Math.max(a, b); i++) set.add(list[i]);
    } else { api.clear(); anchor = k; return; }                    // 그냥 클릭은 원래 하던 일(열기 등)
    ev.preventDefault(); ev.stopPropagation(); paint();
  }, true);
  // 서재 칸 밖의 빈 곳(아래 여백 등)에서 시작해도 된다: 서재가 보이는 첫 화면 전체가 시작 자리
  document.addEventListener('mousedown', ev => {
    if (!document.body.contains(root)) return;
    const zone = root.closest('.home') || root;
    if (ev.button !== 0 || !zone.contains(ev.target) || document.querySelector('.scrim') || ev.target.closest('[data-selk], button, input, select, textarea, a, label, [draggable="true"], [data-act], .lb-pop, .lb-card, .drop')) return;
    const x0 = ev.clientX, y0 = ev.clientY, base = ev.ctrlKey || ev.metaKey || ev.shiftKey ? new Set(set) : new Set();
    let box = null;
    const move = e => {
      if (!box) { if (Math.abs(e.clientX - x0) + Math.abs(e.clientY - y0) < 5) return; box = document.createElement('div'); box.className = 'lb-marq'; document.body.append(box); document.body.classList.add('lb-marqing'); }
      const l = Math.min(x0, e.clientX), t = Math.min(y0, e.clientY), r = Math.max(x0, e.clientX), b = Math.max(y0, e.clientY);
      Object.assign(box.style, { left: l + 'px', top: t + 'px', width: r - l + 'px', height: b - t + 'px' });
      set.clear(); base.forEach(k => set.add(k));
      for (const it of items()) { const q = it.getBoundingClientRect(); if (q.right > l && q.left < r && q.bottom > t && q.top < b) set.add(keyOf(it)); }
      paint();
    };
    const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); if (box) { box.remove(); document.body.classList.remove('lb-marqing'); suppress = true; setTimeout(() => { suppress = false; }, 0); } };
    addEventListener('mousemove', move); addEventListener('mouseup', up);
    ev.preventDefault();
  });
  return api;
}
let sel = null;                                                     // 서재 화면의 고르기 (화 폴더 안이면 쪽, 밖이면 화·만화)
const selItems = () => homeEl ? [...homeEl.querySelectorAll('[data-selk]')] : [];
const libVisible = () => homeEl && document.body.contains(homeEl) && homeEl.offsetParent && !document.querySelector('.scrim');
document.addEventListener('keydown', ev => {
  if (!sel || !libVisible() || ev.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
  if (ev.key === 'Escape' && sel.size()) { sel.clear(); ev.preventDefault(); }
  else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'a' && selItems().length) { sel.all(); ev.preventDefault(); }
  else if (ev.key === 'Delete' && sel.size()) { ev.preventDefault(); curEp ? removePages(sel.keys().map(Number)) : removeMany(sel.keys()); }
});
// 고른 쪽 여러 개 빼기 (화 폴더 안)
async function removePages(pgs){
  const e = entry(curEp); if (!e || !pgs.length) return;
  const n = e.pages || selItems().length; if (pgs.length >= n) return api().toast(L('쪽을 모두 뺄 수는 없습니다. 화를 지우려면 ⋯ → 삭제를 쓰세요.', 'You cannot remove every page.'), 'err');
  sel?.clear();
  return trashPages(e.id, pgs);
}
// ---------- 서재 휴지통 ----------
// 화를 지우면 번역 기록(.duet)과 쪽 그림 폴더가, 쪽을 빼면 그 그림과 말풍선·번역이 저장 폴더의 .duet-trash 로 간다.
// 휴지통에서 되살리면 원래 자리(쪽은 원래 번호 자리)로, ‘완전히 삭제’는 Windows 휴지통을 거치지 않고 바로 지운다
let inTrash = false, trashCount = null;
const libDir = () => api().settings.libraryDir;
async function trashEps(ids){
  const A = api(), N = A.Native, lib = libDir(); if (!N?.libTrashPut || !lib) return;
  let n = 0;
  for (const id of ids) {
    const e = entry(id); if (!e) continue;
    if (A.state().proj?.id === id) await A.home();                 // 열려 있으면 저장하고 닫은 뒤 옮긴다
    const dir = e.epDir && inLib(e.epDir) ? e.epDir : '';
    await N.libTrashPut(lib, { kind: 'ep', entryId: id, title: e.title, series: e.series, ep: e.ep, oneshot: e.oneshot, pages: e.pages, total: e.total,
      coverName: dir && e.cover?.startsWith(dir) ? e.cover.slice(dir.length + 1) : '' }, [e.path, ...(dir ? [dir] : [])]);
    n++;
  }
  if (curEp && ids.includes(curEp)) curEp = null;
  trashCount = null; thumbs.clear(); await A.refreshLib();
  A.toast(L(`${n}개를 서재 휴지통으로 옮겼습니다. 휴지통에서 되살릴 수 있습니다.`, `Moved ${n} to the library trash.`), 'ok', 6000);
}
// 쪽 빼기 → 휴지통: 그 쪽 그림 + 말풍선·글자 칸·그림 레이어를 함께 보관
async function trashPages(id, pgs){
  const A = api(), N = A.Native, lib = libDir();
  try { await ownDir(id); } catch (er) { return A.toast(esc(er.message), 'err'); }
  const p = await A.readEntry(id), sc = p?.scan; if (!sc) return;
  const n = sc.files.length; pgs = [...new Set(pgs)].filter(pg => pg >= 1 && pg <= n).sort((a, b) => a - b);
  if (!pgs.length) return;
  if (pgs.length >= n) return A.toast(L('쪽을 모두 뺄 수는 없습니다. 화를 지우려면 ⋯ → 휴지통으로를 쓰세요.', 'You cannot remove every page.'), 'err');
  const pages = pgs.map(pg => {
    const li = sc.L.map((l, k) => l[0] === pg ? k : -1).filter(k => k >= 0), loc = new Map(li.map((k, j) => [k, j]));
    return { pg, name: sc.names?.[pg - 1] || '', tok: sc.tok?.[pg - 1], done: sc.done ? sc.done[pg - 1] : true, fin: !!sc.fin?.[pg - 1], er: sc.er?.[pg - 1] ?? null, draw: sc.draw?.[pg] || null,
      L: li.map(k => sc.L[k].slice(1)), segs: p.segs.filter(x => x.ln && sc.L[x.ln[0]]?.[0] === pg).map(x => ({ ...x, ln: [loc.get(x.ln[0]), loc.get(x.ln[1]) ?? loc.get(x.ln[0])] })) };
  });
  await N.libTrashPut(lib, { kind: 'pages', entryId: id, title: p.title, pages }, pgs.map(pg => sc.files[pg - 1]));
  const drop = new Set(pgs.map(pg => pg - 1));
  trashCount = null;
  await rewritePages(id, [...Array(n).keys()].filter(k => !drop.has(k)), L(`${pgs.map(x => String(x).padStart(3, '0')).join(', ')}쪽을 서재 휴지통으로 옮겼습니다. 휴지통에서 원래 자리로 되살릴 수 있습니다.`, `Moved ${pgs.length} page(s) to the library trash.`));
  if (NS.Viewer?.isOpen?.() && A.state().proj?.id === id) NS.Viewer.reload(Math.min(pgs[0], n - pgs.length));
}
async function restoreTrash(item){
  const A = api(), N = A.Native, lib = libDir();
  if (item.kind === 'ep') {
    const r = await N.libTrashRestore(lib, item.id);
    await A.refreshLib();
    const e = entry(item.entryId);
    // 같은 이름이 새로 생겨 다른 이름으로 돌아왔으면 쪽 그림 경로를 고친다
    const from = r.meta.moved[1]?.from, to = r.paths[1];
    if (e && from && to && from !== to) { const p = await A.readEntry(e.id); await A.updateEntry(e.id, { epDir: to, scan: { ...p.scan, files: p.scan.files.map(f => f.startsWith(from) ? to + f.slice(from.length) : f) } }); }
    A.toast(L(`“${esc(item.title)}”을(를) 되살렸습니다.`, `Restored “${esc(item.title)}”.`), 'ok');
  } else {
    const e = entry(item.entryId);
    if (!e) {                                                     // 화가 없어졌으면 분류 안 된 만화로 되살린다 (그림만)
      const dir = await N.libEpDir(lib, L('미분류', 'Unsorted'), item.title);
      const r = await N.libTrashRestore(lib, item.id, dir);
      await NS._addOnly(r.paths.map((f, k) => ({ name: item.pages[k]?.name || f.split(/[\\/]/).pop(), duetPath: f })), { title: item.title, epDir: dir });
      return;
    }
    const dir = await ownDir(e.id), r = await N.libTrashRestore(lib, item.id, dir);
    const p = await A.readEntry(e.id), sc = p.scan, n0 = sc.files.length, L0 = sc.L.length;
    const LL = sc.L.slice(), segs = p.segs.slice(), draw = { ...(sc.draw || {}) };
    item.pages.forEach((q, k) => {
      const pg = n0 + k + 1, base = LL.length;
      q.L.forEach(l => LL.push([pg, ...l]));
      q.segs.forEach(x => segs.push({ ...x, ln: [x.ln[0] + base, x.ln[1] + base] }));
      if (q.draw) draw[pg] = q.draw;
    });
    const scan = { ...sc, L: LL, draw, files: sc.files.concat(r.paths), names: (sc.names || []).concat(item.pages.map(q => q.name)), pages: [1, n0 + r.paths.length],
      ...(sc.tok ? { tok: sc.tok.concat(item.pages.map(q => q.tok || NS._tok())) } : {}), ...(sc.done ? { done: sc.done.concat(item.pages.map(q => q.done !== false)) } : {}),
      ...(sc.fin || item.pages.some(q => q.fin) ? { fin: Array.from({ length: n0 }, (_, k) => !!sc.fin?.[k]).concat(item.pages.map(q => !!q.fin)) } : {}),
      ...(sc.er || item.pages.some(q => q.er != null) ? { er: Array.from({ length: n0 }, (_, k) => sc.er?.[k] ?? null).concat(item.pages.map(q => q.er ?? null)) } : {}) };
    NS.Viewer?.dropSrc?.(e.id);
    await A.updateEntry(e.id, { segs, scan });
    const order = [...Array(n0).keys()];                           // 원래 번호 자리로
    item.pages.forEach((q, k) => order.splice(Math.min(q.pg - 1, order.length), 0, n0 + k));
    await rewritePages(e.id, order, L(`“${esc(item.title)}”에 ${item.pages.map(q => String(q.pg).padStart(3, '0')).join(', ')}쪽을 되살렸습니다.`, `Restored ${item.pages.length} page(s) to “${esc(item.title)}”.`));
  }
  trashCount = null;
}
async function purgeTrash(item){
  const A = api();
  if (!await A.confirmBox(L('완전히 삭제', 'Delete permanently'), item ? L(`“${esc(item.title)}”${item.kind === 'pages' ? `의 ${item.pages.length}쪽` : ''}을(를) 완전히 삭제할까요?<br><b>Windows 휴지통을 거치지 않고 바로 지워져 되돌릴 수 없습니다.</b>`, `Delete permanently? This cannot be undone.`) : L('휴지통을 비울까요? 안의 것들이 <b>모두 완전히 삭제되어 되돌릴 수 없습니다.</b>', 'Empty the trash? Everything in it is deleted permanently.'), L('완전히 삭제', 'Delete permanently'), true)) return false;
  await A.Native.libTrashPurge(libDir(), item ? item.id : null);
  trashCount = null;
  A.toast(item ? L('완전히 삭제했습니다.', 'Deleted permanently.') : L('휴지통을 비웠습니다.', 'Trash emptied.'), 'ok');
  return true;
}
async function renderTrash(el){
  const A = api(), N = A.Native;
  el.innerHTML = `<div class="lb-head"><button class="btn ghost lb-sm" data-lb="trashBack">← ${L('서재', 'Library')}</button>
      <span class="lb-crumb"><button class="lb-cb" data-lb="crumb" data-to="home">${L('서재', 'Library')}</button> <span class="lb-dim">›</span> 🗑 <b>${L('휴지통', 'Trash')}</b></span><span style="flex:1"></span>
      <button class="btn line lb-sm danger" data-lb="trashEmpty">${L('휴지통 비우기', 'Empty trash')}</button></div>
    <p class="lb-dim" style="margin:0 0 10px;font-size:12.5px">${L('되살리면 원래 자리로 돌아갑니다(뺀 쪽은 원래 번호 자리로). ‘완전히 삭제’는 Windows 휴지통을 거치지 않고 바로 지웁니다.', 'Restore puts things back where they were. “Delete permanently” skips the Windows Recycle Bin.')}</p>
    <div class="lb-rows" id="lbTrash"><div class="lb-empty">${L('읽는 중…', 'Loading…')}</div></div>`;
  bind(el);
  const list = N?.libTrashList ? await N.libTrashList(libDir()) : [];
  trashCount = list.length; el._trash = list;
  if (!inTrash) return;
  $('#lbTrash', el).innerHTML = list.length ? list.map((t, k) => {
    const cover = t.kind === 'pages' ? t.files[0] : t.coverName && t.files[1] ? t.files[1] + '/' + t.coverName : '';
    const what = t.kind === 'pages' ? L(`“${esc(t.title)}”에서 뺀 ${t.pages.length}쪽 (${t.pages.map(q => String(q.pg).padStart(3, '0')).join(', ')})`, `${t.pages.length} page(s) from “${esc(t.title)}”`)
      : `${esc(t.title)} <span class="lb-dim">· ${t.series ? esc(t.series) : t.oneshot ? L('단편', 'One-shot') : L('분류 안 됨', 'Unsorted')} · ${t.pages || 0}${L('쪽', 'p')} · ${t.total || 0}${L('개 말풍선', ' bubbles')}</span>`;
    return `<div class="lb-row" data-tk="${k}"><span class="lb-th">${cover ? `<img data-cover="${esc(cover)}" alt="" draggable="false">` : '<span>📄</span>'}</span>
      <div class="lb-info"><div class="lb-t">${what}</div><div class="lb-s">${L('지운 때', 'Deleted')} ${esc(A.relTime ? A.relTime(t.deletedAt) : '')}</div></div>
      <div class="lb-acts"><button class="btn line lb-sm" data-lb="trashRestore">↩ ${L('되살리기', 'Restore')}</button><button class="btn line lb-sm danger" data-lb="trashPurge">${L('완전히 삭제', 'Delete permanently')}</button></div></div>`;
  }).join('') : `<div class="lb-empty">${L('휴지통이 비어 있습니다.', 'The trash is empty.')}</div>`;
  $('[data-lb="trashEmpty"]', el).disabled = !list.length;
  loadThumbs(el);
}
// 고른 쪽들을 한 덩어리로 옮기기: to = 원래 순서에서 그 앞에 놓일 쪽(0부터, n이면 맨 뒤)
const moveBlock = (n, group, to) => { const g = new Set(group), rest = [...Array(n).keys()].filter(k => !g.has(k)), at = rest.filter(k => k < to).length; return [...rest.slice(0, at), ...[...g].sort((a, b) => a - b), ...rest.slice(at)]; };
// 고른 화·만화 여러 개 지우기
async function removeMany(ids){
  const list = ids.map(entry).filter(Boolean); if (!list.length) return;
  sel?.clear(); return trashEps(list.map(e => e.id));
}
function bind(el){
  if (el._lbBound) return; el._lbBound = true;
  sel = selector(el, selItems, it => it.dataset.selk);
  // 오른쪽 클릭: 고른 것이 여럿이면 한꺼번에, 아니면 그 화의 메뉴 (화 폴더 안의 쪽은 pageGrid가 맡는다)
  el.addEventListener('change', ev => { const c = ev.target.closest?.('[data-fin]'); if (c) setFin(c.dataset.fin, c.checked); });
  el.addEventListener('contextmenu', ev => {
    const sc = ev.target.closest('[data-lb="series"]'); if (!sc) return;
    ev.preventDefault(); const s = sc.dataset.s;
    const at = { getBoundingClientRect: () => ({ right: ev.clientX + 1, bottom: ev.clientY, left: ev.clientX, top: ev.clientY }) };
    popMenu(at, [
      [L('열기', 'Open'), () => { cur = s; curEp = null; renderHome(el); }],
      [isFin(s) ? L('✓ 완결 풀기 (다시 넣을 수 있게)', 'Unmark complete') : L('✓ 완결로 표시 (더 못 넣게)', 'Mark complete'), () => setFin(s, !isFin(s))],
    ]);
  });
  el.addEventListener('contextmenu', ev => {
    const it = ev.target.closest('[data-drag]'); if (!it || curEp) return;
    ev.preventDefault();
    const at = { getBoundingClientRect: () => ({ right: ev.clientX + 1, bottom: ev.clientY, left: ev.clientX, top: ev.clientY }) };
    const id = it.dataset.drag;
    if (!sel.has(id) || sel.size() < 2) { sel.clear(); return moreMenu(at, id); }
    const ids = sel.keys(), n = ids.length, run = async f => { for (const x of ids) await f(x); sel.clear(); api().refreshLib(); };
    popMenu(at, [
      [L(`${n}개 단편 만화로`, `Make ${n} one-shots`), () => run(toShort)],
      [L(`${n}개 분류 안 된 만화로 빼기`, `Move ${n} to Unsorted`), () => run(toNone)],
      [L(`${n}개 휴지통으로 (Delete)`, `Move ${n} to the trash`), () => removeMany(ids), true],
    ]);
  });
  // 끌어 놓기: 분류 안 된 만화·단편·화 폴더 → 작품 카드(새 화) / 화 폴더(이어 붙이기) / 단편 / 분류 안 함
  let dragId = null, dragIds = [];
  const clear = () => el.querySelectorAll('.lb-over').forEach(x => x.classList.remove('lb-over'));
  el.addEventListener('dragstart', ev => { const d = ev.target.closest?.('[data-drag]'); if (!d) return; dragId = d.dataset.drag; dragIds = sel.has(dragId) && sel.size() > 1 ? sel.keys() : [dragId];
    el.querySelectorAll('[data-drag]').forEach(x => { if (dragIds.includes(x.dataset.drag)) x.classList.add('lb-dragging'); }); el.classList.add('lb-dnd'); ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('application/x-duet-ep', dragId); });
  el.addEventListener('dragend', () => { dragId = null; clear(); el.classList.remove('lb-dnd'); el.querySelectorAll('.lb-dragging').forEach(x => x.classList.remove('lb-dragging')); });
  // 바깥(탐색기)에서 끌어 온 파일: 놓을 자리를 표시만 하고, 놓기는 창 전체 처리(index.html → dropFiles)가 맡는다
  el.addEventListener('dragover', ev => {
    if (dragId || !ev.dataTransfer?.types?.includes('Files')) return;
    const t = ev.target.closest('[data-drop]'); clear();
    if (t && !isFin(finSer(t))) t.classList.add('lb-over');
  });
  el.addEventListener('dragleave', ev => { if (!dragId && !el.contains(ev.relatedTarget)) clear(); });
  el.addEventListener('drop', () => { if (!dragId) clear(); });
  el.addEventListener('dragover', ev => {
    if (!dragId) return;
    const t = ev.target.closest('[data-drop]'); clear();
    if (!t || (t.dataset.drop === 'ep' && dragIds.includes(t.dataset.id)) || isFin(finSer(t))) return;
    ev.preventDefault(); ev.stopPropagation(); ev.dataTransfer.dropEffect = 'move'; t.classList.add('lb-over');
  });
  el.addEventListener('drop', async ev => {
    if (!dragId) return;
    const t = ev.target.closest('[data-drop]'), ids = dragIds; ev.preventDefault(); ev.stopPropagation(); clear(); dragId = null;
    if (!t || blocked(finSer(t))) return;
    const k = t.dataset.drop;
    try {
      if (k === 'ep') {
        const src = ids.filter(x => x !== t.dataset.id);
        if (src.length > 1) {
          const de = entry(t.dataset.id);
          if (!await api().confirmBox(L('화에 이어 붙이기', 'Append to episode'), L(`고른 ${src.length}개를 <b>${esc(de?.title || '')}</b> 뒤에 차례대로 이어 붙일까요? 번역도 함께 옮겨지고, 붙인 것들은 목록에서 사라집니다.`, `Append ${src.length} items to <b>${esc(de?.title || '')}</b>?`), L('이어 붙이기', 'Append'))) return;
        }
        for (const id of src) await mergeEp(id, t.dataset.id, src.length > 1);
      }
      else for (const id of ids) {
        if (k === 'series' || k === 'newep') await toSeries(id, t.dataset.s);
        else if (k === 'short') await toShort(id);
        else if (k === 'none') await toNone(id);
      }
      if (k === 'trash') { await trashEps(ids); }
      sel.clear();
    } catch (e) { api().toast(L('옮기지 못했습니다: ', 'Could not move it: ') + esc(e.message), 'err', 7000); }
    renderHome(el);
  });
  el.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-lb]'); if (!b || !el.contains(b)) return;
    const k = b.dataset.lb, id = b.closest('[data-id]')?.dataset.id;
    if (k === 'series') { cur = b.dataset.s; curEp = null; return renderHome(el); }
    if (k === 'back') { cur = curEp = null; return renderHome(el); }
    if (k === 'ep') { if (ev.target.closest('[data-lb="more"]')) return; curEp = id; return renderHome(el); }
    if (k === 'upEp') { curEp = null; return renderHome(el); }
    if (k === 'addPages') { const e = (api().state().lib || []).find(x => x.id === id); return e && !blocked(e.series) && importNew(e.series, null, { ep: e.ep }); }
    if (k === 'ocr') {
      const e = entry(id); if (!e) return;
      const p = await api().readEntry(id); let pgs = (p?.scan?.done || []).map((d, i) => d ? 0 : i + 1).filter(Boolean);
      if (!pgs.length) return api().toast(L('모든 쪽을 이미 읽었습니다. 다시 읽을 쪽을 골라(Ctrl+클릭·끌어서 고르기) 누르세요.', 'Every page is read. Select pages to recognize again.'), 'ok', 6000);
      return NS._autoOcr(id, pgs);
    }
    if (k === 'crumb') return go(b.dataset.to, b.dataset.s);
    if (k === 'trash') { inTrash = true; cur = curEp = null; return renderHome(el); }
    if (k === 'trashBack') { inTrash = false; return renderHome(el); }
    if (k === 'trashEmpty') { if (await purgeTrash(null)) renderHome(el); return; }
    if (k === 'trashRestore' || k === 'trashPurge') {
      const t = el._trash?.[+b.closest('[data-tk]')?.dataset.tk]; if (!t) return;
      b.disabled = true;
      try { if (k === 'trashRestore') await restoreTrash(t); else if (!await purgeTrash(t)) { b.disabled = false; return; } }
      catch (er) { api().toast(esc(er.message), 'err', 7000); }
      return renderHome(el);
    }
    if (k === 'aiTr') return aiTranslate(id);
    if (k === 'eraseTx') return eraseSel(id);
    if (k === 'copySrc') return copySource(id);
    if (k === 'pasteTr') return pasteTranslation(id);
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
      const cx = c.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height);   // 투명한 그림이 검게 보이지 않게
      cx.drawImage(bm, 0, 0, c.width, c.height); bm.close();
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
    ...(e.oneshot ? [] : [[L('단편 만화로 분류', 'Mark as one-shot'), () => toShort(e.id).then(() => api().refreshLib())]]),
    ...(e.series || e.oneshot ? [[L('분류 안 된 만화로 빼기', 'Move to Unsorted'), () => toNone(e.id).then(() => api().refreshLib())]] : []),
    ...(N && (e.epDir || e.cover) ? [[L('쪽 그림 폴더 열기', 'Open the page folder'), () => N.openFolder(e.epDir || e.cover.replace(/[\\/][^\\/]+$/, ''))]] : []),
    ...(N && e.path ? [[L('번역 기록 파일 위치 보기', 'Show the project file'), () => N.showInFolder(e.path)]] : []),
    [L('휴지통으로 (Delete)', 'Move to the trash (Delete)'), () => removeEp(e), true],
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
  await relocate(e.id, { ep, title: titleOf(e.series, ep) }, e.series, ep);
}
async function moveEp(e){
  const names = groups().list.map(([n]) => n);
  const series = await api().promptBox(L(`작품 이름 (지금 있는 작품: ${names.join(', ') || '없음'})`, `Series name (existing: ${names.join(', ') || 'none'})`), e.series || names[0] || e.title);
  if (!series || series === e.series || blocked(series)) return;
  const ep = e.ep || nextEp(series);
  await relocate(e.id, { series, ep, title: titleOf(series, ep), oneshot: false }, series, ep);
}
// ---------- 완결 작품: 체크해 두면 화·쪽을 더 넣지 못한다 (체크를 풀면 다시 넣을 수 있다) ----------
function isFin(s){ return !!(s && api().settings.libDone?.[s]); }
function finSer(t){ if (!t) return ''; const k = t.dataset?.drop; return k === 'series' || k === 'newep' ? t.dataset.s : k === 'ep' ? (entry(t.dataset.id)?.series || '') : ''; }
function blocked(s){
  if (!isFin(s)) return false;
  api().toast(L(`<b>${esc(s)}</b>은(는) 완결된 작품이라 더 넣을 수 없습니다. 작품 화면의 ‘✓ 완결’ 체크를 풀면 다시 넣을 수 있습니다.`, `<b>${esc(s)}</b> is marked complete, so nothing can be added. Untick “✓ Complete” in the series to add again.`), 'err', 6000);
  return true;
}
function setFin(s, on){
  const st = api().settings; st.libDone = { ...(st.libDone || {}) };
  if (on) st.libDone[s] = true; else delete st.libDone[s];
  api().saveSettings();
  api().toast(on ? L(`<b>${esc(s)}</b>을(를) 완결로 표시했습니다. 이제 화·쪽을 더 넣을 수 없습니다.`, `<b>${esc(s)}</b> is now complete; nothing more can be added.`) : L(`<b>${esc(s)}</b>의 완결 표시를 풀었습니다. 다시 넣을 수 있습니다.`, `<b>${esc(s)}</b> is no longer complete.`), 'ok');
  if (homeEl) renderHome(homeEl);
}
// ---------- 옮기기 (끌어 놓기·메뉴) ----------
const entry = id => (api().state().lib || []).find(x => x.id === id);
// 쪽 그림 폴더도 서재 안에서 함께 옮긴다 (서재 밖의 원본 폴더는 그대로)
async function relocate(id, patch, folder, name){
  const A = api(), N = A.Native, lib = A.settings.libraryDir;
  const p = await A.readEntry(id); if (!p) return;
  const files = p.scan?.files || [], old = p.epDir || (files[0] ? files[0].replace(/[\\/][^\\/]+$/, '') : '');
  let extra = {};
  if (N?.libMoveDir && lib && old) {
    const nd = await N.libMoveDir(old, lib, folder, name);
    if (nd && nd !== old) extra = { epDir: nd, scan: { ...p.scan, files: files.map(f => f.startsWith(old) ? nd + f.slice(old.length) : f) } };
  }
  NS.Viewer?.dropSrc?.(id);
  await A.updateEntry(id, { ...patch, ...extra });
}
async function toSeries(id, name){
  const e = entry(id); if (!e || !name) return;
  if (e.series === name || blocked(name)) return;
  const ep = nextEp(name);
  await relocate(id, { series: name, ep, title: titleOf(name, ep), oneshot: false }, name, ep);
  api().toast(L(`“${esc(e.title)}”을(를) <b>${esc(name)} / ${esc(ep)}</b>(으)로 넣었습니다.`, `Moved “${esc(e.title)}” to <b>${esc(name)} / ${esc(ep)}</b>.`), 'ok');
}
async function toShort(id){
  const e = entry(id); if (!e || e.oneshot) return;
  await relocate(id, { series: '', ep: '', oneshot: true }, L('단편', 'One-shots'), e.title);
  api().toast(L(`“${esc(e.title)}”을(를) 단편 만화로 옮겼습니다.`, `“${esc(e.title)}” is now a one-shot.`), 'ok');
}
async function toNone(id){
  const e = entry(id); if (!e || (!e.series && !e.oneshot)) return;
  await relocate(id, { series: '', ep: '', oneshot: false }, L('미분류', 'Unsorted'), e.title);
  api().toast(L(`“${esc(e.title)}”을(를) 분류 안 된 만화로 뺐습니다.`, `Moved “${esc(e.title)}” to Unsorted.`), 'ok');
}
// 화 폴더 위에 놓기: 그 화 뒤에 쪽을 이어 붙인다 (번역·글자 설정·그림 레이어도 그대로) — 놓은 쪽은 하나로 합쳐지고 사라진다
async function mergeEp(srcId, dstId, quiet = false){
  const A = api(), N = A.Native, se = entry(srcId), de = entry(dstId);
  if (!se || !de || !N || blocked(de.series)) return;
  const a = await A.readEntry(srcId); let b = await A.readEntry(dstId);
  if (a?.scan?.mode !== 'manga' || a.scan.kind !== 'img' || b?.scan?.mode !== 'manga' || b.scan.kind !== 'img' || !A.settings.libraryDir) return A.toast(L('그림으로 만든 만화끼리만 이어 붙일 수 있습니다.', 'Only comics made from images can be merged.'), 'err');
  const off = b.scan.files.length, n = a.scan.files.length;
  const ok = quiet || await A.confirmBox(L('화에 이어 붙이기', 'Append to episode'), L(`“${esc(se.title)}”의 ${n}쪽을 <b>${esc(de.title)}</b> 뒤에 이어 붙일까요? (${String(off + 1).padStart(3, '0')}번부터)<br>번역과 꾸민 것도 함께 옮겨지고, “${esc(se.title)}”은(는) 하나로 합쳐져 목록에서 사라집니다.`, `Append the ${n} page(s) of “${esc(se.title)}” to <b>${esc(de.title)}</b> (from ${String(off + 1).padStart(3, '0')})? Its translations move too, and it disappears from the list.`), L('이어 붙이기', 'Append'));
  if (!ok) return;
  let dir; try { dir = await ownDir(dstId); b = await A.readEntry(dstId); } catch (er) { return A.toast(esc(er.message), 'err'); }
  const nf = [];
  for (let k = 0; k < n; k++) {
    const r = await N.readPath(a.scan.files[k]);
    const name = String(off + k + 1).padStart(3, '0') + ((/\.[^.\\/]+$/.exec(a.scan.files[k])?.[0]) || '.png').toLowerCase();
    nf.push(await N.libPutFile(dir, name, r.data));
  }
  // AI 지우개로 지운 그림(쪽마다 한 장)도 함께 옮겨 붙인다
  for (const [pg, d] of Object.entries(a.scan.draw || {})) {
    const f = a.scan.files[+pg - 1]; if (!d?.hf || !f) continue;
    const sp = f.includes('\\') ? '\\' : '/', src = f.replace(/[\\/][^\\/]+$/, '') + sp + '지운 그림' + sp + d.hf;
    try { const r = await N.readPath(src); await N.libPutFile(dir + (dir.includes('\\') ? '\\' : '/') + '지운 그림', d.hf, r.data); } catch {}
  }
  const L0 = b.scan.L.length, a0 = a.scan.pages?.[0] || 1, rid = () => Math.random().toString(36).slice(2, 10);
  const draw = { ...(b.scan.draw || {}) };
  for (const [pg, d] of Object.entries(a.scan.draw || {})) draw[+pg - a0 + 1 + off] = d;
  const scan = { ...b.scan, L: b.scan.L.concat(a.scan.L.map(l => [l[0] - a0 + 1 + off, ...l.slice(1)])), files: b.scan.files.concat(nf), names: (b.scan.names || []).concat(a.scan.names || []), pages: [b.scan.pages?.[0] || 1, off + n], draw,
    ...(b.scan.done || a.scan.done ? { done: (b.scan.done || b.scan.files.map(() => true)).concat(a.scan.done || a.scan.files.map(() => true)) } : {}),
    ...(b.scan.fin || a.scan.fin ? { fin: Array.from({ length: off }, (_, k) => !!b.scan.fin?.[k]).concat(Array.from({ length: n }, (_, k) => !!a.scan.fin?.[k])) } : {}),
    ...(b.scan.er || a.scan.er ? { er: Array.from({ length: off }, (_, k) => b.scan.er?.[k] ?? null).concat(Array.from({ length: n }, (_, k) => a.scan.er?.[k] ?? null)) } : {}),
    ...(b.scan.tok ? { tok: b.scan.tok.concat(a.scan.tok?.length === n ? a.scan.tok : nf.map(() => NS._tok())) } : {}) };
  const segs = b.segs.concat(a.segs.map(x => ({ ...x, id: rid(), ln: x.ln ? [x.ln[0] + L0, x.ln[1] + L0] : x.ln })));
  thumbs.clear();   NS.Viewer?.dropSrc?.(dstId); NS.Viewer?.dropSrc?.(srcId);
  await A.updateEntry(dstId, { segs, scan });
  const oldDir = a.epDir;
  await A.removeEntry(srcId);
  if (oldDir && A.settings.libraryDir && oldDir.startsWith(A.settings.libraryDir)) await N.libTrash(oldDir).catch(() => {});
  A.toast(L(`${n}쪽을 <b>${esc(de.title)}</b> 뒤에 이어 붙였습니다.`, `Appended ${n} page(s) to <b>${esc(de.title)}</b>.`), 'ok');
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
  if (st.libDone?.[name]) { st.libDone = { ...st.libDone, [nn]: true }; delete st.libDone[name]; api().saveSettings(); }
  // 쪽 그림 폴더도 새 작품 이름 폴더로 옮긴다 (서재 밖 원본 폴더는 그대로)
  for (const e of groups().series.get(name) || []) await relocate(e.id, { series: nn, title: e.title === titleOf(name, e.ep) ? titleOf(nn, e.ep) : e.title }, nn, e.ep || e.title);
  cur = nn; api().refreshLib();
}
async function removeEp(e){ return trashEps([e.id]); }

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
const canAppend = e => e && e.mode === 'manga' && !!api().Native && !!api().settings.libraryDir;
// 서재(저장 폴더) 안인가: 그 밖의 폴더(사용자가 가져온 원본 폴더)에는 절대 쓰거나 이름을 바꾸지 않는다
const inLib = f => { const lib = api().settings.libraryDir; if (!lib || !f) return false; const n = x => x.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase(); return n(f).startsWith(n(lib) + '/'); };
// 이 화의 쪽 그림이 서재 안 자기 폴더에 있게 한다: 원본 폴더를 가리키던 예전 화는 서재 폴더로 001, 002…로 복사해 옮겨 쓴다 (원본은 그대로)
async function ownDir(id){
  const A = api(), N = A.Native, lib = A.settings.libraryDir, p = await A.readEntry(id), sc = p?.scan;
  if (!sc || sc.kind !== 'img' || !N || !lib) throw new Error(L('저장 폴더가 없어 쪽을 정리할 수 없습니다.', 'No library folder.'));
  if (p.epDir && inLib(p.epDir) && sc.files.every(f => inLib(f))) return p.epDir;
  const dir = p.series ? await N.libEpDir(lib, p.series, p.ep || p.title) : p.oneshot ? await N.libEpDir(lib, L('단편', 'One-shots'), p.title) : await N.libEpDir(lib, L('미분류', 'Unsorted'), p.title);
  const files = [];
  for (let k = 0; k < sc.files.length; k++) {
    const r = await N.readPath(sc.files[k]);
    files.push(await N.libPutFile(dir, String(k + 1).padStart(3, '0') + ((/\.[^.\\/]+$/.exec(sc.files[k])?.[0]) || '.png').toLowerCase(), r.data));
  }
    thumbs.clear();
  NS.Viewer?.dropSrc?.(id);
  await A.updateEntry(id, { epDir: dir, scan: { ...sc, files } });
  return dir;
}
const epOf = (ser, ep) => (groups().series.get(ser) || []).find(e => (e.ep || '') === ep) || null;

// ---------- 새 화 가져오기 / 있는 화에 쪽 이어 붙이기 ----------
// 그림·압축 파일: 원래 파일 이름 순서대로 1번부터 (‘넣은 순서’로 바꿀 수 있다) · 압축 파일: 안의 파일 이름 순서대로 1번부터 · PDF: 쪽 순서대로
// 이미 있는 화를 고르면 그 화 뒤에 이어 붙이고 번호도 이어서 매긴다 (한 장씩 넣을 때)
async function importNew(series = null, files = null, opt = {}){
  const A = api(), { toast } = A;
  // 서재에서 작품·화 폴더를 열어 둔 채 파일을 넣으면 그 작품(그 화)으로
  if (!series && !opt.oneshot && cur) { series = cur; if (curEp && !opt.ep) { const e = groups().series.get(cur)?.find(x => x.id === curEp); if (e) opt = { ...opt, ep: e.ep }; } else opt = { ...opt, ctx: true }; }
  if (blocked(series) || blocked(opt.direct?.into?.series) || blocked(opt.direct?.where === 'series' ? opt.direct.ser : '')) return;
  files ||= await NS._pickFiles();
  if (!files?.length) return;
  const bad = files.filter(f => /\.(rar|cbr|7z|cb7|tar|alz|egg)$/i.test(f.name));
  if (bad.length) toast(L('RAR·7z 압축은 열 수 없습니다. ZIP(CBZ)으로 압축하거나 풀어서 그림을 넣어 주세요.', 'RAR/7z archives are not supported. Use ZIP (CBZ) or the images themselves.'), 'err', 7000);
  const pdfs = files.filter(NS._isPdf);
  let imgs = [], fromPdf = null;
  try {
    for (const f of files) {                                    // 넣은 순서 그대로 (압축 파일은 그 자리에 안의 그림을 이름순으로)
      if (NS._isPdf(f)) continue;
      if (isZip(f)) imgs.push(...await unzipImages(f));
      else if (NS._IMG_EXT.test(f.name) || /^image\//.test(f.type)) imgs.push(f);
    }
  } catch (e) { return toast(esc(e.message), 'err', 7000); }
  if (!pdfs.length && !imgs.length) return bad.length ? null : toast(L('PDF · 그림(JPG·PNG·WEBP 등) · ZIP(CBZ) 파일만 열 수 있습니다.', 'Only PDF, image or ZIP (CBZ) files can be opened.'), 'err');
  if (pdfs.length > 1 || (pdfs.length && imgs.length)) return toast(L('PDF는 한 번에 한 개만, 그림·압축 파일은 그것끼리만 고를 수 있습니다.', 'Choose a single PDF, or images/ZIPs only.'), 'err');
  // PDF: 쪽을 잘라 그리지 않고 안에 들어 있는 그림을 원래 해상도 그대로 꺼낸다 (그림이 없는 PDF만 쪽을 그림으로)
  if (pdfs.length) {
    toast(L('PDF 안의 그림을 꺼내는 중…', 'Extracting images from the PDF…'), 'ok', 2500);
    const ex = await NS._pdfImages?.(pdfs[0]).catch(() => null);
    if (ex?.files.length) {
      fromPdf = { name: pdfs[0].name, ...ex }; imgs = ex.files; pdfs.length = 0;
      if (ex.skipped) toast(L(`새 그림이 없는 쪽 ${ex.skipped}개(글자만 있는 쪽, 앞 쪽과 같은 그림 등)는 건너뛰었습니다.`, `Skipped ${ex.skipped} page(s) with no images.`), 'ok', 6000);
    } else toast(L('이 PDF에는 따로 들어 있는 그림이 없어 쪽을 그대로 그림으로 만듭니다.', 'This PDF has no embedded images, so each page is rendered as an image.'), 'ok', 6000);
  }
  let src;
  try { src = pdfs.length ? await NS._pdfSource(await pdfs[0].arrayBuffer()) : NS._imageSource(imgs.map(f => async () => f)); }
  catch (e) { return toast(esc(e.message), 'err', 6000); }
  const isPdf = !!pdfs.length, base = (fromPdf || pdfs[0] || files.find(isZip) || imgs[0]).name.replace(/\.[^.]+$/, '');
  const names = groups().list.map(([n]) => n);
  // 그림을 몇 장만 넣으면(한 장씩 끊어 넣기) 기본은 ‘분류 안 함’: 서재 밖에 두었다가 끌어서 작품·화 폴더에 넣는다
  const few = !isPdf && !fromPdf && !files.some(isZip) && imgs.length <= 3 && !opt.oneshot && !opt.newEp && !opt.ep;
  const where0 = opt.oneshot ? 'short' : few ? 'none' : 'series';
  const s0 = series || (names.includes(base) ? base : base.replace(/[\s_\-]*(第?\d+\s*(화|話|巻|권|ep\.?|vol\.?)?)$/i, '').trim() || base);
  const pages = Array.from({ length: src.count }, (_, i) => ({ n: i + 1, url: '', on: true, name: isPdf ? '' : imgs[i].name }));
  let order = pages.slice();                                    // 화면·번호 순서 (끌어서 바꿀 수 있다)
  // 그림을 한꺼번에 여러 장 넣으면 압축 파일처럼 원래 파일 이름 순서대로 1번부터 (‘넣은 순서’ 버튼으로 바꿀 수 있다)
  if (!isPdf && !fromPdf && !files.some(isZip)) order.sort((a, b) => nat.compare(a.name, b.name));
  const removed = [];
  let closed = false, epTouched = !!opt.ep, started = false;
  const defEp = ser => nextEp(ser);
  // 쪽 그림을 화 폴더에 001, 002… 로 저장
  const saveAll = async ({ w, ser, ep, into }, keep, tick) => {
    const N = A.Native, lib = A.settings.libraryDir;
    const dir = into ? await ownDir(into.id) : (N && lib ? (w === 'short' ? await N.libEpDir(lib, L('단편', 'One-shots'), ser) : w === 'none' ? await N.libEpDir(lib, L('미분류', 'Unsorted'), ser) : await N.libEpDir(lib, ser, ep)) : '');
    const s = into ? (into.pages || 0) : 0, out = [];
    for (let k = 0; k < keep.length; k++) {
      tick?.(L(`쪽 그림 저장 중… ${k + 1} / ${keep.length}`, `Saving pages… ${k + 1} / ${keep.length}`));
      const p = keep[k], num = String(s + k + 1).padStart(3, '0');
      let blob, name;
      if (isPdf) { const c = await src.canvas(p.n, { max: 2600 }); blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92)); c.width = c.height = 0; name = num + '.jpg'; }
      else { const f = imgs[p.n - 1]; blob = f; name = num + (/\.[^.]+$/.exec(f.name)?.[0] || '.png').toLowerCase(); }
      const file = new File([blob], name, { type: blob.type });
      if (dir) file.duetPath = await N.libPutFile(dir, name, await blob.arrayBuffer());
      out.push(file);
    }
    out.dir = dir; src.close(); thumbs.clear();
    return out;
  };
  // 글자 인식으로: 이어 붙이기 / 새로 만들기 (quick: 설정 창 없이 지금 언어 설정으로 바로)
  const launch = ({ w, ser, ep, into }, out, quick) => {
    // 넣으면 글자 인식은 뒤에서 저절로 (ocr.js autoOcr)
    if (into) return NS._appendOnly(into.id, out);
    const pre = w === 'none' ? { title: ser, epDir: out.dir } : w === 'short' ? { title: ser, oneshot: true, epDir: out.dir } : { title: titleOf(ser, ep), series: ser, ep, epDir: out.dir };
    return NS._addOnly(out, pre);
  };
  // 끌어다 놓기: 창 없이 놓은 곳으로 바로 (작품 카드 → 새 화, 화 폴더 → 이어 붙이기, 단편, 그 밖 → 분류 안 함)
  if (opt.direct) {
    const d = opt.direct, into = d.into || null;
    if (into && !canAppend(into)) { src.close(); return toast(L('이 화에는 이어 붙일 수 없습니다 (그림으로 만든 만화 화만 됩니다).', 'Pages can only be appended to comic episodes made from images.'), 'err', 7000); }
    const w = into ? (into.oneshot ? 'short' : 'series') : d.where, ser = into ? (into.series || into.title) : (d.ser || base), ep = into ? (into.ep || '') : w === 'series' ? nextEp(ser) : '';
    const t = { w, ser, ep, into };
    const where = into ? L(`${esc(into.title)} 뒤에 이어 붙이는 중`, `Appending to ${esc(into.title)}`) : w === 'series' ? `${esc(ser)} / ${esc(ep)}` : w === 'short' ? L(`단편 / ${esc(ser)}`, `One-shot / ${esc(ser)}`) : L(`분류 안 됨 / ${esc(ser)}`, `Unsorted / ${esc(ser)}`);
    toast(`${where} · ${L(order.length + '쪽', order.length + ' page(s)')}`, 'ok', 3000);
    try { const out = await saveAll(t, order); launch(t, out, true); }
    catch (e) { toast(L('쪽 그림을 저장하지 못했습니다: ', 'Could not save the pages: ') + esc(e.message), 'err', 8000); }
    return;
  }
  const m = A.modal({
    title: L('쪽 고르기', 'Choose pages'),
    body: `<div class="lb-imp">
      <div class="grid2">
        <label class="fld"><span id="lbSerLbl">${L('작품', 'Series')}</span><input class="inp" id="lbSer" list="lbSerList" value="${esc(s0)}"><datalist id="lbSerList">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist></label>
        <label class="fld" id="lbEpWrap"><span>${L('화', 'Episode')}</span><input class="inp" id="lbEp" list="lbEpList" value="${esc(opt.ep || defEp(s0))}"><datalist id="lbEpList"></datalist></label>
      </div>
      <div class="lb-where"><span>${L('어디에 둘까요', 'Put it in')}</span>
        <label><input type="radio" name="lbWhere" value="none"${where0 === 'none' ? ' checked' : ''}> ${L('분류 안 함', 'Unsorted')}<small>${L('서재 밖에 두었다가 나중에 끌어서 작품·화 폴더에 넣기', 'keep it outside; drag it into a series or episode later')}</small></label>
        <label><input type="radio" name="lbWhere" value="series"${where0 === 'series' ? ' checked' : ''}> ${L('작품의 화', 'Series episode')}<small>${L('작품 / 화 폴더', 'series / episode folder')}</small></label>
        <label><input type="radio" name="lbWhere" value="short"${where0 === 'short' ? ' checked' : ''}> ${L('단편 만화', 'One-shot')}<small>${L('화 없이 한 편 (한두 장이어도 됨)', 'a single story, even one or two pages')}</small></label></div>
      <div class="lb-app" id="lbApp"></div>
      <div class="lb-imp-bar"><span id="lbCnt"></span><span style="flex:1"></span>
        ${isPdf ? '' : `<button class="btn ghost lb-sm" id="lbByName" title="${esc(L('파일 이름 순서로 다시 늘어놓기', 'Re-order by file name'))}">${L('파일 이름순', 'By name')}</button><button class="btn ghost lb-sm" id="lbByIn" title="${esc(L('넣은 순서로 되돌리기', 'Back to the order you added them'))}">${L('넣은 순서', 'As added')}</button>`}
        <button class="btn ghost lb-sm" id="lbUndo" disabled title="${esc(L('마지막으로 뺀 쪽 되살리기 (Ctrl+Z)', 'Bring back the last removed page (Ctrl+Z)'))}">↺ ${L('되살리기', 'Undo')}</button>
        <button class="btn ghost lb-sm" id="lbAll" disabled>${L('모두 되살리기', 'Restore all')}</button></div>
      <div class="lb-pgs" id="lbPgs"></div>
      <div class="note" style="margin-top:10px">${L('번호는 보이는 순서대로 1번부터 매겨 <b>001, 002…</b> 로 저장합니다 (끌어서 순서를 바꿀 수 있습니다). 필요 없는 쪽은 ✕로 빼세요. 이미 있는 화를 고르면 그 화 뒤에 이어 붙이고 번호도 이어집니다.', 'Pages are numbered 1, 2… in the order shown and saved as <b>001, 002…</b> (drag to re-order). Press ✕ to drop a page. Choosing an existing episode appends to it and continues the numbering.')}</div></div>`,
    foot: `<button class="btn line" data-close>${L('취소', 'Cancel')}</button><button class="btn primary" id="lbGo">${L('넣기', 'Add')}</button>`,
    onMount: (el, close) => {
      const grid = $('#lbPgs', el);
      const where = () => el.querySelector('input[name="lbWhere"]:checked').value;
      const titleBox = { none: base, short: base, series: s0 }; let lastW = where0;
      const target = () => { const w = where(), ser = $('#lbSer', el).value.trim(), ep = $('#lbEp', el).value.trim(); return w === 'short' ? { ser, ep: '', e: shortOf(ser), one: true, w } : w === 'none' ? { ser, ep: '', e: null, w } : { ser, ep, e: epOf(ser, ep), w }; };
      if (where0 !== 'series') $('#lbSer', el).value = base;
      const start = () => { const { e } = target(); return e ? (e.pages || 0) : 0; };
      const draw = () => {
        const on = order.filter(p => p.on), s = start(), { ser, ep, e, one: isOne, w } = target();
        $('#lbSerLbl', el).textContent = w !== 'series' ? L('제목', 'Title') : L('작품', 'Series');
        $('#lbSer', el).setAttribute('list', w === 'series' ? 'lbSerList' : '');
        $('#lbEpWrap', el).style.visibility = w !== 'series' ? 'hidden' : '';
        grid.innerHTML = on.map((p, k) => `<div class="lb-pg" draggable="true" data-n="${p.n}"><div class="lb-pi">${p.url ? `<img src="${p.url}" alt="" draggable="false">` : '<i class="lb-spin"></i>'}</div><span><b>${String(s + k + 1).padStart(3, '0')}</b>${p.name ? ` <small title="${esc(p.name)}">${esc(p.name)}</small>` : isPdf ? ` <small>p.${p.n}</small>` : ''}</span><button class="lb-x" data-x="${p.n}" title="${esc(L('이 쪽 빼기', 'Remove this page'))}">✕</button></div>`).join('');
        $('#lbCnt', el).innerHTML = L(`전체 ${pages.length}쪽 · <b>${on.length}쪽</b> 사용${removed.length ? ` · ${removed.length}쪽 뺌` : ''}`, `${pages.length} pages · <b>${on.length}</b> kept${removed.length ? ` · ${removed.length} removed` : ''}`);
        $('#lbUndo', el).disabled = $('#lbAll', el).disabled = !removed.length;
        $('#lbGo', el).disabled = !on.length;
        const eps = w !== 'series' ? [] : groups().series.get(ser) || [], last = eps[eps.length - 1];
        $('#lbEpList', el).innerHTML = eps.map(x => `<option value="${esc(x.ep)}">`).join('');
        $('#lbApp', el).innerHTML = w === 'none'
          ? `<span class="lb-tag none">${L('분류 안 함', 'Unsorted')}</span> ${L(`서재의 ‘분류 안 된 만화’에 둡니다. 나중에 작품 카드나 화 폴더 위로 끌어다 놓으면 그 안으로 들어갑니다.`, `Kept under “Unsorted”. Drag it onto a series card or an episode folder later.`)}`
          : isOne
          ? (e ? `<span class="lb-tag">${L('이어 붙이기', 'Append')}</span> ${L(`단편 <b>${esc(ser)}</b>이(가) 이미 있습니다 — 지금 ${e.pages}쪽 뒤에 <b>${String(s + 1).padStart(3, '0')}</b>번부터 이어 붙입니다.`, `One-shot <b>${esc(ser)}</b> exists — appending from <b>${String(s + 1).padStart(3, '0')}</b>.`)}`
               : `<span class="lb-tag one">${L('단편', 'One-shot')}</span> ${L(`<b>단편 / ${esc(ser || '?')}</b> 폴더를 새로 만듭니다.`, `Creates the folder <b>One-shots / ${esc(ser || '?')}</b>.`)}`)
          : e
          ? `<span class="lb-tag">${L('이어 붙이기', 'Append')}</span> <button class="btn ghost lb-sm" id="lbNewEp" style="order:9">${L(`새 화(${esc(nextEp(ser))})로 만들기`, `Make a new episode (${esc(nextEp(ser))})`)}</button> ${L(`<b>${esc(ep)}</b>가 이미 있습니다 — 지금 ${e.pages}쪽 뒤에 <b>${String(s + 1).padStart(3, '0')}</b>번부터 이어 붙입니다.`, `<b>${esc(ep)}</b> exists — appending after its ${e.pages} pages, from <b>${String(s + 1).padStart(3, '0')}</b>.`)}`
          : `<span class="lb-tag new">${L('새 화', 'New')}</span> ${L(`<b>${esc(ser || '?')} / ${esc(ep || '?')}</b> 폴더를 새로 만듭니다.`, `Creates the folder <b>${esc(ser || '?')} / ${esc(ep || '?')}</b>.`)}${last ? ` <button class="btn ghost lb-sm" id="lbLast">${L(`마지막 화(${esc(last.ep)})에 이어 붙이기`, `Append to the last episode (${esc(last.ep)})`)}</button>` : ''}`;
        $('#lbGo', el).textContent = e ? L('이어 넣기', 'Append') : L('넣기', 'Add');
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
      el.querySelectorAll('input[name="lbWhere"]').forEach(r => r.addEventListener('change', () => {
        titleBox[lastW] = $('#lbSer', el).value; lastW = where(); $('#lbSer', el).value = titleBox[lastW] ?? base;   // 칸마다 쓰던 이름 기억
        if (lastW === 'series' && !epTouched) $('#lbEp', el).value = defEp($('#lbSer', el).value.trim());
        draw();
      }));
      // 작은 그림 만들기 (한 장씩)
      (async () => {
        for (const p of pages) {
          if (closed) return;
          try { const c = await src.canvas(p.n, { max: 260 }); p.url = c.toDataURL('image/jpeg', 0.8); c.width = c.height = 0; } catch { p.url = ''; }
          const im = grid.querySelector(`.lb-pg[data-n="${p.n}"] .lb-pi`); if (im && p.url) im.innerHTML = `<img src="${p.url}" alt="" draggable="false">`;
        }
      })();
      $('#lbGo', el).onclick = async () => {
        const { ser: s1, ep: e1, e: into, w } = target(), ser = s1 || base, ep = w !== 'series' ? '' : (e1 || nextEp(ser)), keep = order.filter(p => p.on);
        if (!keep.length) return;
        if (w === 'series' && blocked(ser)) return;
        if (into && !canAppend(into)) return toast(L('이 화에는 이어 붙일 수 없습니다 (그림으로 만든 만화 화만 됩니다). 다른 화 이름을 쓰세요.', 'Pages can only be appended to comic episodes made from images. Use another episode name.'), 'err', 7000);
        const go = $('#lbGo', el); go.disabled = true; el.querySelectorAll('button, input').forEach(b => b.disabled = true);
        try {
          const out = await saveAll({ w, ser, ep, into }, keep, t => { go.textContent = t; });
          started = true; close();
          launch({ w, ser, ep, into }, out, false);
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
.lb-cb{background:none;border:0;padding:2px 4px;border-radius:6px;color:var(--ink2);font:inherit;cursor:pointer}.lb-cb:hover{background:var(--accent-soft);color:var(--accent);text-decoration:underline}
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
.lb-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0 0 10px}.lb-hint{font-size:12px;margin-left:4px}
.lb-sel{outline:2px solid var(--accent)!important;outline-offset:2px;background:color-mix(in srgb,var(--accent) 10%,transparent)!important;border-radius:10px}
.lb-pg.lb-dragging,.lb-row.lb-dragging,.lb-epc.lb-dragging{opacity:.4}
.lb-marq{position:fixed;border:1px solid var(--accent);background:color-mix(in srgb,var(--accent) 14%,transparent);z-index:60;pointer-events:none;border-radius:2px}
body.lb-marqing{user-select:none;cursor:default}
.lb-pg.mark-l .lb-pi{box-shadow:-4px 0 0 var(--accent)}
.lb-pg.mark-r .lb-pi{box-shadow:4px 0 0 var(--accent)}
.lb-app{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12.5px;margin:-2px 0 6px;min-height:28px}
.lb-tag{font-size:11px;font-weight:700;padding:2px 7px;border-radius:6px;background:var(--amber-soft);color:var(--amber)}
.lb-epc{position:relative;cursor:pointer}
.lb-epc.done{border-color:var(--teal)}
.lb-epc .lb-more{position:absolute;right:6px;top:6px;background:rgba(255,255,255,.85);height:24px;padding:0 7px}
.lb-pgfin{border-color:var(--teal)!important}.lb-pgfin .lb-pi{position:relative}
.lb-pger .lb-pi{position:relative}.lb-pgeb{position:absolute;left:4px;bottom:4px;font-size:10.5px;padding:1px 6px;border-radius:8px;background:rgba(255,255,255,.92);color:var(--ink2);box-shadow:0 1px 3px rgba(0,0,0,.18)}
.lb-pgfb{position:absolute;right:5px;bottom:5px;padding:1px 6px;border-radius:8px;background:var(--teal);color:#fff;font-size:11px;font-weight:700;line-height:17px}
.lb-finb{position:absolute;right:6px;bottom:6px;padding:1px 7px;border-radius:9px;background:rgba(20,24,30,.78);color:#fff;font-size:11px;font-weight:700;letter-spacing:.02em;line-height:18px}
.lb-finb-in{position:static;display:inline-block;background:var(--teal)}
.lb-fin{display:inline-flex;align-items:center;gap:5px;font-size:13px;font-weight:600;padding:3px 10px;border:1px solid var(--line,#ccc);border-radius:8px;cursor:pointer;user-select:none}
.lb-fin.on{background:var(--teal);border-color:var(--teal);color:#fff}
.lb-fin input{margin:0;accent-color:#fff}
.lb-finnote{margin:14px 0;padding:10px 14px;border-radius:10px;border:1px dashed var(--teal);color:var(--teal);font-size:13px;font-weight:600}
.lb-done{position:absolute;right:7px;bottom:6px;width:22px;height:22px;border-radius:50%;background:var(--teal);color:#fff;font-size:12px;display:flex;align-items:center;justify-content:center}
.lb-dim{color:var(--ink3);font-size:13px}
.lb-pgs-v{max-height:none;overflow:visible}
.lb-pgs-v .lb-pg{background:none;padding:0;border:0;cursor:pointer}
.lb-pgs-v .lb-pg:hover .lb-pi{border-color:var(--accent)}
.lb-pgs-v .lb-pi img{opacity:0;transition:opacity .2s}
.lb-pgs-v .lb-pi img.on{opacity:1}
.lb-pgbar{width:100%;height:4px;flex:none}
.lb-tag.one{background:var(--blue-soft);color:var(--blue);font-style:normal}
.lb-where{display:flex;flex-wrap:wrap;align-items:flex-start;gap:6px 14px;margin:2px 0 8px;font-size:12.5px}
.lb-where>span{font-weight:700;color:var(--ink3);padding-top:2px}
.lb-where label{display:flex;flex-direction:column;gap:1px;padding:5px 9px;border:1px solid var(--line);border-radius:9px;cursor:pointer;position:relative;padding-left:26px}
.lb-where label input{position:absolute;left:8px;top:7px}
.lb-where label:has(input:checked){border-color:var(--accent);background:var(--accent-soft)}
.lb-where small{font-size:10.5px;color:var(--ink3)}
.lb-dnd [data-drop]{transition:outline-color .1s}
.lb-over{outline:2px dashed var(--accent)!important;outline-offset:2px;background:var(--accent-soft)!important}
.lb-dragging{opacity:.4}
.lb-row[draggable]{cursor:grab}
.lb-drop-h{border-radius:8px;padding:3px 4px}
.lb-sm-empty{padding:10px;font-size:12px}
.lb-newep{margin-top:10px;padding:12px;border:1.5px dashed var(--line2);border-radius:12px;text-align:center;font-size:12.5px;color:var(--ink3)}
.lb-dnd .lb-newep{border-color:var(--accent);color:var(--accent)}
.lb-tag.none{background:var(--bg2);color:var(--ink2)}
.lb-tag.new{background:var(--teal-soft);color:var(--teal)}
.lb-spin{width:16px;height:16px;border-radius:50%;border:2px solid var(--line2);border-top-color:var(--accent);animation:lbspin .8s linear infinite}
@keyframes lbspin{to{transform:rotate(360deg)}}
`;
const st = document.createElement('style'); st.textContent = css; document.head.append(st);

// 바깥 파일을 서재에 끌어다 놓기: 놓은 자리로 바로 넣는다 (창 없음)
// 화 폴더 → 그 화 뒤에 이어 붙이기 · 작품 카드/새 화 칸 → 새 화 · 단편 → 단편 · 분류 안 된 만화 → 분류 안 함
// 빈 곳: 화 폴더 안이면 그 화, 작품 안이면 새 화, 서재 첫 화면이면 쪽 고르기 창
async function dropFiles(files, target){
  const t = target?.closest?.('[data-drop]'), lib = api().state().lib || [];
  const k = t?.dataset.drop;
  if (blocked(finSer(t)) || (!k && blocked(cur || entry(curEp)?.series))) return;
  if (k === 'ep') { const into = lib.find(x => x.id === t.dataset.id); if (into) return importNew(null, files, { direct: { into } }); }
  if (k === 'series' || k === 'newep') return importNew(t.dataset.s, files, { direct: { where: 'series', ser: t.dataset.s } });
  if (k === 'short') return importNew(null, files, { direct: { where: 'short' } });
  if (k === 'none') return importNew(null, files, { direct: { where: 'none' } });
  if (curEp) { const into = lib.find(x => x.id === curEp); if (into) return importNew(null, files, { direct: { into } }); }
  if (cur) return importNew(cur, files, { direct: { where: 'series', ser: cur } });
  return importNew(null, files);
}
// 경로(서재 › 작품 › 화) 누르기: 그 자리로
function go(to, s){
  inTrash = to === 'trash'; curEp = null; cur = to === 'series' ? s : null;
  if (!homeEl) return;
  renderHome(homeEl);
  if (to === 'short' || to === 'none') homeEl.querySelector(`[data-sec="${to}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  else homeEl.closest('.home')?.scrollTo?.({ top: 0 });
}
// 뷰어 등 서재 밖에서: 프로젝트를 닫고 서재의 그 자리로
async function goFrom(to, s, id){
  await api().home();
  if (to === 'ep' && id) return showEp(id);
  go(to, s);
}
function showEp(id){ const e = entry(id); if (!e) return; inTrash = false; cur = e.series || null; curEp = id; refreshEp(); }
NS.Lib = { setFinPages, setErasePages, aiPut, go, goFrom, dropFiles, showEp, refreshEp, trashEps, trashPages, renderHome, importNew, zip, pdf, openEp, exportEp };
// 첫 화면이 먼저 그려졌으면 서재로 다시 그린다
setTimeout(() => { if (api() && !api().state().proj) { const el = document.getElementById('recentWrap'); if (el) renderHome(el); } }, 0);
})();
