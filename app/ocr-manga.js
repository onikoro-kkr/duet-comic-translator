/* =====================================================================
   Duet 추가 기능 — 만화 글자 인식
   ---------------------------------------------------------------------
   app/ocr.js 가 불러온다 (원본 앱은 이 파일을 모른다).
   쪽마다 ① 글자 덩어리(말풍선·내레이션 상자)를 찾고 ② 덩어리별로 글을 읽는다.
     · 일본어      : manga-ocr (만화 글씨로 학습한 모델 — 세로쓰기·후리가나에 강하다)
     · 그 밖의 언어 : 잘라 낸 덩어리를 Tesseract 로 읽는다 (영어 만화의 대문자 손글씨체 등)
   모델은 작업자(app/ocr-manga-worker.js) 안에서 돈다. 인터넷·AI·API 키를 쓰지 않는다.
   ===================================================================== */
(() => {
'use strict';
const NS = window.DuetOCR; if (!NS) return;
const L = (ko, en) => (NS._api()?.UI_LANG || 'ko') === 'ko' ? ko : en;
const PAGE_SIDE = 2200;        // 쪽 그림의 긴 변 (덩어리를 잘라 읽을 때의 해상도)

function startWorker(){
  const w = new Worker(new URL('ocr-manga-worker.js', document.baseURI));
  let seq = 0; const wait = new Map();
  w.onmessage = ev => { const p = wait.get(ev.data.id); if (!p) return; wait.delete(ev.data.id); ev.data.ok ? p.res(ev.data.result) : p.rej(new Error(ev.data.error)); };
  w.onerror = ev => { for (const p of wait.values()) p.rej(new Error(ev.message || 'worker')); wait.clear(); };
  return {
    call: (op, data = {}, transfer = []) => new Promise((res, rej) => { const id = ++seq; wait.set(id, { res, rej }); w.postMessage({ id, op, ...data }, transfer); }),
    stop: () => { w.terminate(); for (const p of wait.values()) p.rej(new Error('stopped')); wait.clear(); },
  };
}
const explain = e => /MODELS_MISSING/.test(String(e?.message))
  ? new Error(L('만화 모델 파일이 없거나 손상되었습니다. 다시 받아 주세요.', 'The comic models are missing or damaged. Please download them again.'))
  : e;
const mb = n => Math.round(n / 1048576) + 'MB';

// ---------- 모델 받기 ----------
// groups: ['ocr'] (말풍선 찾기·글자 읽기) / ['ocr', 'erase'] (+ 글자 지우기). 다 있으면 바로 주소를 돌려주고,
// 없으면 받을지 묻는 창을 띄워 받은 뒤 돌려준다. 받지 않고 닫으면 null.
const asking = new Map();       // 같은 모델을 묻는 창이 겹쳐 뜨지 않도록
function ensureModels(groups, why){
  const k = groups.join('+');
  if (!asking.has(k)) asking.set(k, askModels(groups, why).finally(() => asking.delete(k)));
  return asking.get(k);
}
async function askModels(groups, why){
  const N = NS._api()?.Native;
  if (!N?.modelsStatus) return {};                           // 브라우저판: app/vendor/manga 에서 읽는다
  let st = await N.modelsStatus();
  const urls = () => Object.assign({}, ...groups.map(g => st[g]?.urls || {}));
  if (groups.every(g => st[g]?.ready)) return urls();
  const { modal, esc } = NS._api();
  const need = groups.filter(g => !st[g]?.ready), size = need.reduce((n, g) => n + st[g].size - st[g].have, 0);
  const names = { ocr: L('말풍선 찾기·글자 읽기', 'bubble detection & reading'), erase: L('글자 지우기', 'text erasing') };
  return new Promise(resolve => {
    let ok = false, busy = false, off = null;
    const m = modal({
      title: L('만화 모델 받기', 'Download comic models'),
      body: `<p style="margin:0 0 10px;line-height:1.7;color:var(--ink2)">${esc(why || '')}</p>
        <p style="margin:0 0 12px;line-height:1.7;color:var(--ink2)">${L('필요한 모델', 'Needed')}: <b>${need.map(g => names[g]).join(' · ')}</b> — ${L('약', 'about')} <b>${mb(size)}</b>.<br>
        ${L('한 번만 받으면 됩니다. 받은 뒤에는 인터넷 없이 이 PC 안에서만 돌아갑니다.', 'This is a one-time download. Afterwards everything runs offline on this PC.')}</p>
        <div class="progress-bar" style="height:6px"><span class="p3" id="mdBar" style="width:0%"></span></div>
        <p id="mdTxt" style="margin:8px 0 0;font-size:12.5px;color:var(--ink3)">${L('받다가 끊겨도 다음에 이어 받습니다.', 'If interrupted, it resumes next time.')}</p>`,
      foot: `<button class="btn line" data-close>${L('나중에', 'Later')}</button><button class="btn primary" id="mdGo">${L('받기', 'Download')} (${mb(size)})</button>`,
      onMount: (el, close) => {
        const bar = el.querySelector('#mdBar'), txt = el.querySelector('#mdTxt'), go = el.querySelector('#mdGo');
        go.onclick = async () => {
          if (busy) return; busy = true; go.disabled = true; go.textContent = L('받는 중…', 'Downloading…');
          let t0 = performance.now();
          off = N.onModelsProgress(i => {
            if (i.state === 'downloading' || i.state === 'verifying') {
              bar.style.width = (i.got / i.total * 100).toFixed(1) + '%';
              const sp = i.got / Math.max(1, (performance.now() - t0) / 1000);
              txt.textContent = i.state === 'verifying' ? L('받은 파일을 확인하는 중…', 'Checking the downloaded file…')
                : `${mb(i.got)} / ${mb(i.total)} · ${(sp / 1048576).toFixed(1)}MB/s${sp > 0 ? ` · ${L('남은 시간 약', 'about')} ${Math.ceil((i.total - i.got) / sp / 60)}${L('분', ' min left')}` : ''}`;
            }
          });
          const r = await N.modelsDownload(need);
          off?.(); off = null; busy = false;
          if (r.ok) { st = r.status; ok = true; close(); return; }
          go.disabled = false; go.textContent = L('다시 받기 (이어서)', 'Retry (resume)');
          txt.textContent = r.error === 'cancelled' ? L('멈췄습니다. 다시 받기를 누르면 이어 받습니다.', 'Stopped. Retry to resume.')
            : L('받지 못했습니다: ', 'Download failed: ') + r.error + L(' — 인터넷 연결을 확인한 뒤 다시 받기를 눌러 주세요.', ' — check the connection and retry.');
          txt.style.color = 'var(--red)';
        };
      },
    });
    const obs = new MutationObserver(() => {
      if (document.body.contains(m.el)) return;
      obs.disconnect(); if (busy) N.modelsCancel(); off?.();
      resolve(ok ? urls() : null);
    });
    obs.observe(document.body, { childList: true });
  });
}

// 읽는 순서: 먼저 칸 순서(작업자가 쪽 그림의 흰 여백으로 나눈 것)대로 묶고, 한 칸 안에서는 덩어리들을
// 빈 띠로 나눠 간다 — 가로로 갈라지면 위 → 아래, 아니면 세로로 갈라 읽는 방향대로(일본 만화는 오른쪽 → 왼쪽).
function order(blocks, rtl, panels = []){
  const split = (list, lo, hi) => {            // lo~hi 구간이 서로 겹치지 않는 묶음들로 나눈다
    const groups = []; let end = -Infinity;
    for (const b of [...list].sort((a, c) => a[lo] - c[lo])) { if (b[lo] >= end) groups.push([]); groups[groups.length - 1].push(b); end = Math.max(end, b[hi]); }
    return groups;
  };
  const walk = list => {
    if (list.length < 2) return list;
    const rows = split(list, 'y0', 'y1'); if (rows.length > 1) return rows.flatMap(walk);
    const cols = split(list, 'x0', 'x1'); if (cols.length > 1) return (rtl ? cols.reverse() : cols).flatMap(walk);
    return [...list].sort((a, c) => (a.y0 - c.y0) || (rtl ? c.x1 - a.x1 : a.x0 - c.x0));   // 서로 얽혀 있으면 위에서부터
  };
  if (panels.length < 2) return walk(blocks);
  const groups = panels.map(() => []);
  for (const b of blocks) {
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; let best = 0, bd = Infinity;
    panels.forEach((p, i) => { const dx = Math.max(p[0] - cx, 0, cx - p[2]), dy = Math.max(p[1] - cy, 0, cy - p[3]), d = dx * dx + dy * dy; if (d < bd) { bd = d; best = i; } });
    groups[best].push(b);
  }
  return groups.flatMap(walk);
}

// 일반 글자 인식 엔진이 읽은 글 다듬기: 줄을 잇고, 지우다 남은 테두리 조각(| ~ " 등)이 줄 끝에 붙은 것을 뗀다
const STRAY = /^[\s|~_=\\/<>«»"“”'‘’`^*·•:;,.\-—–]+(?=[\p{L}\p{N}])|(?<=[\p{L}\p{N}.!?…])[\s|~_=\\/<>«»`^*·•\-—–]+$/gu;
function tidy(text, spaceless){
  const lines = (text || '').split(/\n+/).map(t => t.trim().replace(STRAY, '').replace(/\s*[|~]\s*/g, ' ').trim()).filter(t => /[\p{L}\p{N}]/u.test(t));
  return lines.join(spaceless ? '' : ' ').replace(/\s+/g, spaceless ? '' : ' ').trim();
}

/* opts: { lang, rtl, pages: [쪽 번호…], onProgress(done, total, phase), signal: { cancelled, stop } }
   반환: { pages: [{ no, w, h, blocks: [{ x0, y0, x1, y1, text, conf }] } …], done, total, ep } */
async function recognize(src, opts){
  const sig = opts.signal || {}, halt = () => sig.cancelled || sig.stop;
  const useTess = opts.lang !== 'ja';
  const code = useTess ? NS._tess.codes[opts.lang]?.[0] : null;
  if (useTess && !code) throw new Error(L('이 언어는 글자 인식을 지원하지 않습니다.', 'OCR is not available for this language.'));
  const spaceless = /^(ja|zh)/.test(opts.lang);
  const urls = opts.urls || await ensureModels(['ocr'], L('만화(말풍선) 방식으로 읽으려면 모델이 필요합니다.', 'Comic mode needs the comic models.'));
  if (!urls) throw new Error('CANCELLED');
  let w = startWorker(), tess = null, ep = '';
  // 작업자가 멈추면(첫 계산이 끝나지 않는 일이 가끔 있다) 새로 띄워 한 번 더 한다. 취소는 기다리지 않고 바로 받는다
  const live = (p, ms) => new Promise((res, rej) => {
    const iv = setInterval(() => { if (sig.cancelled) { clearInterval(iv); rej(new Error('CANCELLED')); } }, 250);
    after(p, ms).then(v => { clearInterval(iv); res(v); }, e => { clearInterval(iv); rej(e); });
  });
  const init = async () => { try { ({ ep } = await live(w.call('init', { need: { ocr: !useTess }, urls }), 240000)); } catch (e) { throw e.message === 'timeout' || e.message === 'CANCELLED' ? e : explain(e); } };
  const again = async fn => {
    for (let k = 0; ; k++) {
      try { return await fn(); }
      catch (e) {
        if (e.message !== 'timeout') throw e;
        const slow = () => new Error(L('인식이 너무 오래 걸려 멈췄습니다. 다시 해 보세요.', 'Recognition took too long and was stopped. Please try again.'));
        if (k) throw slow();
        w.stop(); w = startWorker();
        if (fn !== init) try { await init(); } catch (e2) { throw e2.message === 'timeout' ? slow() : e2; }
      }
    }
  };
  try {
    opts.onProgress?.(0, opts.pages.length, 'init');
    await again(init);
    if (useTess) { tess = await NS._tess.makeWorker(code); await tess.setParameters({ tessedit_pageseg_mode: '6' }); }
    const out = [];
    opts.onProgress?.(0, opts.pages.length, 'ocr', ep);
    for (const no of opts.pages) {
      if (halt()) break;
      const c = await src.canvas(no, { max: PAGE_SIDE });
      try {
        let { blocks, panels } = await again(async () => { const bm = await createImageBitmap(c); return live(w.call('page', { bitmap: bm, wantText: !useTess, rtl: !!opts.rtl }, [bm]), 90000); });
        if (useTess) for (const b of blocks) {
          const cc = document.createElement('canvas'); cc.width = b.crop.width; cc.height = b.crop.height;
          cc.getContext('2d').drawImage(b.crop, 0, 0); b.crop.close(); delete b.crop;
          if (opts.debug) (opts.debug.crops ||= []).push(cc.toDataURL('image/png'));
          if (sig.cancelled || b.ink < 0.004) { cc.width = cc.height = 0; b.text = ''; continue; }   // 글자 영역이 거의 없으면 그림을 잘못 잡은 것
          const { data } = await tess.recognize(cc);
          cc.width = cc.height = 0;
          b.text = tidy(data.text, spaceless); b.conf = (data.confidence || 0) / 100;
          if (opts.debug) (opts.debug.raw ||= []).push([data.text, b.conf, +b.ink.toFixed(4)]);
          if (b.conf < 0.6 && !/[\p{L}\p{N}]{3,}/u.test(b.text)) b.text = '';                       // 믿기 어렵고 낱말다운 것도 없는 조각
        }
        else for (const b of blocks) if (b.conf < 0.4) b.text = '';                                   // manga-ocr 가 자신 없어 하는 덩어리(그림을 잘못 잡은 것)
        blocks = order(blocks.filter(b => (b.text || '').trim()), !!opts.rtl, panels);
        if (opts.debug) (opts.debug.panels ||= []).push(panels.map(p => p.map(Math.round)));
        const one = { no, w: c.width, h: c.height, blocks };
        out.push(one);
        if (opts.onPage) try { await opts.onPage(one); } catch (e) { console.error(e); }   // 한 쪽씩 바로 넣는다 (뒤에서 인식할 때)
      } finally { c.width = c.height = 0; }
      opts.onProgress?.(out.length, opts.pages.length, 'ocr', ep);
    }
    return { pages: out, done: out.length, total: opts.pages.length, ep };
  } finally {
    w.stop();
    try { await tess?.terminate(); } catch {}
  }
}

// 인식 결과 → 프로젝트에 넣을 모양: 덩어리 하나가 문장 하나. L 은 덩어리마다 [쪽 번호, x0, y0, x1, y1] (쪽 크기를 1000 으로 본 좌표)
function toProject(pages){
  const lines = [], segs = []; let chars = 0, confSum = 0;
  for (const pg of pages) for (const b of pg.blocks) {
    const li = lines.push([pg.no, ...[b.x0 / pg.w, b.y0 / pg.h, b.x1 / pg.w, b.y1 / pg.h].map(v => Math.round(v * 1000))]) - 1;
    segs.push({ s: b.text, ln: [li, li] });
    chars += b.text.length; confSum += (b.conf || 0) * b.text.length;
  }
  return { text: segs.map(x => x.s).join('\n'), segs, lines, chars, conf: chars ? confSum / chars * 100 : 0 };
}

// ---------- 뷰어가 쓰는 작업자 (글자 지우기 · 고른 영역 읽기) ----------
// 하나를 띄워 두고 일을 차례로 맡긴다. 필요한 모델은 처음 쓸 때 더 불러온다.
// 일마다 우선순위가 있다: 손으로 한 일(AI 지우개·고른 곳 읽기) 2 > 보고 있는 쪽 지우기 1 > 미리 지워 두기 0.
// 그래서 뒤에서 미리 지우는 일이 쌓여 있어도 방금 칠한 AI 지우개가 먼저 돈다.
// 작업자가 멈추면(가끔 첫 계산이 끝나지 않는 일이 있다) 정해 둔 시간 뒤 작업자를 새로 띄우고 그 일을 한 번 더 한다.
let tool = null;
const after = (p, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout')), ms); p.then(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); }); });
function toolCall(need, urls, op, make, pri = 1, limit = 60000){
  if (!tool) tool = { w: startWorker(), q: [], busy: false, need: {}, ready: false };
  const t = tool;
  return new Promise((res, rej) => {
    const job = { pri, res, rej, tries: 0, run: async () => {
      if (!t.ready || Object.keys(need).some(k => need[k] && !t.need[k])) {
        try { await after(t.w.call('init', { need, urls }), 240000); } catch (e) { throw e.message === 'timeout' ? e : explain(e); }
        Object.assign(t.need, need); t.ready = true;
      }
      const { msg, transfer } = await make();
      return after(t.w.call(op, msg, transfer), limit);
    } };
    let i = t.q.findIndex(j => j.pri < pri); if (i < 0) i = t.q.length;
    t.q.splice(i, 0, job); pump(t);
  });
}
async function pump(t){
  if (t.busy) return; t.busy = true;
  while (t.q.length && tool === t) {
    const j = t.q.shift();
    try { j.res(await j.run()); }
    catch (e) {
      if (e.message === 'timeout' && tool === t && j.tries++ < 1) {     // 멈춘 작업자를 버리고 새로 띄워 다시
        t.w.stop(); t.w = startWorker(); t.need = {}; t.ready = false; t.q.unshift(j); continue;
      }
      j.rej(e.message === 'timeout' ? new Error(L('작업이 너무 오래 걸려 멈췄습니다. 다시 해 보세요.', 'The task took too long and was stopped. Please try again.')) : e);
    }
  }
  t.busy = false;
}
// 그림을 미리 떠 두고(쪽을 넘겨 원본 캔버스를 비워도 되게), 다시 할 때만 새로 뜬다
const snap = async canvas => { let bm = await createImageBitmap(canvas); return async () => { const b = bm || await createImageBitmap(canvas); bm = null; return b; }; };
// boxes 는 쪽 그림 픽셀 좌표 [x0, y0, x1, y1]. 원래 글자만 지운다
async function erasePage(canvas, boxes, urls, opts = {}){
  const get = await snap(canvas);
  return toolCall({}, urls, 'erase', async () => { const bm = await get(); return { msg: { bitmap: bm, boxes, mk: opts.mk }, transfer: [bm] }; }, opts.pri ?? 1, 60000);
}
// 잘라 낸 그림 하나를 일본어 만화 글자로 읽는다 (manga-ocr)
async function readCrop(canvas, urls){
  const get = await snap(canvas);
  return toolCall({ ocr: true }, urls, 'read', async () => { const bm = await get(); return { msg: { bitmap: bm }, transfer: [bm] }; }, 2, 60000);
}
// AI 지우개: 잘라 낸 그림과 칠한 자리(같은 크기)를 넣으면 메운 그림을 돌려준다
async function inpaint(canvas, maskCanvas, urls){
  const g1 = await snap(canvas), g2 = await snap(maskCanvas);
  return toolCall({ erase: true }, urls, 'fill', async () => { const bm = await g1(), mk = await g2(); return { msg: { bitmap: bm, mask: mk }, transfer: [bm, mk] }; }, 2, 120000);
}
function stopEraser(){
  const t = tool; tool = null; if (!t) return;
  t.w.stop(); for (const j of t.q.splice(0)) j.rej(new Error('stopped'));
}

NS.Manga = { recognize, toProject, order, tidy, ensureModels, erasePage, readCrop, inpaint, stopEraser };
})();
