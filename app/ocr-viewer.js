/* =====================================================================
   Duet 추가 기능 — 스캔본·만화 뷰어
   ---------------------------------------------------------------------
   app/ocr.js 가 불러온다 (원본 앱은 이 파일을 모른다).
   글자 인식으로 만든 프로젝트를 ‘읽는 화면’으로 보여 준다: 왼쪽에 원본 쪽,
   오른쪽에 그 쪽의 글과 번역. 원본 앱의 작업 화면 위를 통째로 덮는 별도 화면이며,
   원본 앱의 화면·스타일은 바꾸지 않는다 (색 변수와 .btn 모양만 빌려 쓴다).
   번역·되돌리기·저장은 원본 앱의 기능을 그대로 부른다 (DuetOCR.init 으로 받은 도구).
   ===================================================================== */
(() => {
'use strict';
const NS = window.DuetOCR; if (!NS) return;
let api = null;
const L = (ko, en) => (api?.UI_LANG || 'ko') === 'ko' ? ko : en;
const $ = (s, el = document) => el.querySelector(s);
const KEY = 'duet-scan-viewer';
const st = Object.assign({ side: 420, fit: 'page', zoom: 1, show: 'both', overlay: false, erase: true }, (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })());
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };
const VIEW_SIDE = 2400;        // 쪽 그림을 그리는 긴 변 (확대해도 선명하도록 넉넉하게)

let el = null, open = false, projId = null, page = 0, sel = -1;
let srcP = null, srcFor = null, seq = 0, listKey = '', topKey = '', lastWheel = 0, cur = null;
const cache = new Map();       // 쪽 번호 → 그려 둔 그림 (앞뒤 쪽을 빨리 넘기려고 몇 장만 둔다)
const erased = new Map();      // '쪽:상자들' → 원래 글자를 지운 그림
let eraseUrls = null, erasing = 0;

const css = `
#scanView{position:fixed;inset:0;z-index:40;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);font-size:14px}
#scanView[hidden],#scanView [hidden]{display:none!important}
#scanView .sv-top{display:flex;align-items:center;gap:6px;height:54px;padding:0 12px;border-bottom:1px solid var(--line);background:var(--panel);flex:none;white-space:nowrap}
#scanView .sv-top .btn{height:32px;padding:0 10px;font-size:13px;flex:none}
#scanView .sv-top .btn.on{background:var(--hover);color:var(--accent)}
#scanView .sv-title{font-weight:600;font-size:14.5px;overflow:hidden;text-overflow:ellipsis;min-width:60px;margin:0 6px}
#scanView .sv-grow{flex:1;min-width:8px}
#scanView .sv-sep{width:1px;height:22px;background:var(--line);margin:0 4px;flex:none}
#scanView #svPage{width:52px;height:30px;text-align:center;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);font:inherit;font-size:13px}
#scanView #svCount{color:var(--ink3);font-size:13px}
#scanView .sv-run{color:var(--ink2);font-size:13px}
#scanView .sv-body{flex:1;min-height:0;display:flex}
#scanView .sv-stage{flex:1;min-width:0;overflow:auto;background:var(--bg2);padding:14px;display:flex}
#scanView .sv-page{position:relative;margin:auto;flex:none;background:#fff;box-shadow:0 2px 14px rgba(0,0,0,.22)}
#scanView .sv-page canvas{display:block;width:100%;height:100%}
#scanView .sv-stage.cmp{gap:14px}
#scanView.region .sv-page{cursor:crosshair}
#scanView .sv-sel{position:absolute;z-index:4;border:2px dashed var(--accent);background:color-mix(in srgb,var(--accent) 12%,transparent);pointer-events:none}
#scanView .sv-page.orig{margin-right:0}
#scanView .sv-page.orig + .sv-page{margin-left:0}
#scanView .sv-tag{position:absolute;left:8px;top:8px;z-index:3;padding:2px 8px;border-radius:10px;background:rgba(0,0,0,.55);color:#fff;font-size:11.5px;pointer-events:none}
#scanView .sv-layer{position:absolute;inset:0}
#scanView .sv-box{position:absolute;border-radius:6px;cursor:pointer;outline:1.5px solid transparent;transition:outline-color .12s,background .12s}
#scanView .sv-box:hover{outline-color:rgba(232,146,0,.55)}
#scanView .sv-box.on{outline-color:rgba(232,146,0,.95);background:rgba(255,186,48,.22)}
#scanView .sv-badge{position:absolute;top:-13px;min-width:18px;height:18px;padding:0 4px;border-radius:9px;background:var(--accent);color:#fff;font:600 11px/18px var(--sans,system-ui);text-align:center;box-shadow:0 1px 3px rgba(0,0,0,.3)}
#scanView .sv-hl{position:absolute;background:rgba(255,186,48,.30);outline:1.5px solid rgba(232,146,0,.85);border-radius:2px;pointer-events:none}
#scanView .sv-ov{position:absolute;display:flex;align-items:center;justify-content:center;text-align:center;overflow:visible;background:#fff;color:#111;border-radius:14px;padding:3px;line-height:1.25;word-break:keep-all;overflow-wrap:anywhere;cursor:pointer;font-family:var(--sans,system-ui)}
#scanView .sv-ov.clean{background:transparent;border-radius:0}
#scanView .sv-ov.src{opacity:.55}
#scanView .sv-ov.on{cursor:move;outline:1.5px dashed rgba(232,146,0,.95);outline-offset:1px}
#scanView .sv-rh{position:absolute;right:-6px;bottom:-6px;width:12px;height:12px;border-radius:3px;background:#fff;border:2px solid rgba(232,146,0,.95);cursor:nwse-resize;z-index:2}
#scanView .sv-stage.pan{cursor:grab}
#scanView .sv-stage.panning,#scanView .sv-stage.panning *{cursor:grabbing!important}
#scanView .sv-erase{font-size:12.5px;color:var(--ink3)}
#scanView .sv-msg{margin:auto;text-align:center;color:var(--ink3);font-size:13.5px;line-height:1.8}
#scanView .sv-grip{width:7px;margin:0 -3px;cursor:col-resize;z-index:2;flex:none}
#scanView .sv-side{flex:none;display:flex;flex-direction:column;background:var(--panel);min-width:0}
#scanView .sv-left{border-right:1px solid var(--line)}
#scanView .sv-ph{flex:none;padding:9px 12px 5px;font-size:11.5px;font-weight:700;letter-spacing:.04em;color:var(--ink3);text-transform:uppercase;border-top:1px solid var(--line)}
#scanView .sv-ph:first-child{border-top:0}
#scanView .sv-trbox{flex:none;display:flex;flex-direction:column;gap:6px;padding:2px 10px 10px}
#scanView .sv-trbox .btn{height:34px;justify-content:center;font-size:13px}
#scanView .sv-trbox > .btn.primary{height:38px;font-size:14px}
#scanView .sv-row2{display:flex;gap:6px}#scanView .sv-row2 .btn{flex:1;min-width:0;padding:0 8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#scanView .sv-running:not(:has(:not([hidden]))){display:none}
#scanView .sv-running .sv-run{flex:1;align-self:center}
#scanView .sv-opts{display:flex;flex-wrap:wrap;gap:4px;padding-top:2px}
#scanView .sv-opts .btn{height:30px;padding:0 10px;font-size:12.5px;border:1px solid var(--line);border-radius:15px}
#scanView .sv-opts .btn.on{background:color-mix(in srgb,var(--accent) 16%,transparent);border-color:var(--accent);color:var(--accent)}
#scanView .sv-opts .sv-erase{flex-basis:100%;padding:2px 4px}
#scanView .sv-right{flex:none;width:300px;display:flex;flex-direction:column;border-left:1px solid var(--line);background:var(--panel);overflow-y:auto;min-height:0}
#scanView .sv-note{padding:4px 14px 12px;color:var(--ink3);font-size:12.5px;line-height:1.6}#scanView .sv-note .btn{margin-top:8px;height:30px;font-size:12.5px}
#scanView .sv-right .tp-bar{border:0;background:none;padding:2px 12px 12px;gap:8px 6px}
#scanView .sv-right .tp-who{flex-basis:100%;min-width:0;font-weight:600;color:var(--ink2)}
#scanView .sv-right .tp-font{flex:1 1 100%;max-width:none;text-align:left}
#scanView .sv-right .tp-bar label:has(input[type=color]){flex-basis:100%;justify-content:space-between}
#scanView .sv-right .tp-bar label:has(input[type=color]) input[type=range]{flex:1;width:auto}
#scanView .sv-right .tp-bar label:has(input[type=color]) > :first-child{margin-left:auto}
#scanView .sv-right .tp-sep{flex-basis:100%;height:1px;width:auto;margin:2px 0}
#scanView .sv-right .tp-chip{max-width:100%}
#scanView .sv-right .dp-bar{border:0;background:none;flex-direction:column;align-items:stretch;gap:8px;padding:2px 12px 12px}
#scanView .sv-right .dp-bar label{justify-content:space-between}#scanView .sv-right .dp-bar input[type=range]{flex:1;width:auto}
#scanView .sv-right .dp-hint{margin-left:0}
#scanView .sv-right .dp{max-height:none;border-bottom:0;flex:1 0 auto}
#scanView .sv-tabs{display:flex;gap:4px;padding:8px 10px;border-bottom:1px solid var(--line);flex:none}
#scanView .sv-tabs .btn{flex:1;justify-content:center;height:30px;font-size:12.5px;padding:0 6px}
#scanView .sv-tabs .btn.on{background:var(--hover);color:var(--accent)}
#scanView .sv-list{flex:1;min-height:0;overflow:auto;padding:8px 10px 40px}
#scanView .sv-empty{padding:30px 10px;text-align:center;color:var(--ink3);font-size:13px;line-height:1.7}
#scanView .sv-item{display:flex;gap:8px;padding:9px 8px;margin-bottom:6px;border:1px solid transparent;border-radius:10px;background:var(--card)}
#scanView .sv-item.on{border-color:var(--accent)}
#scanView .sv-item.busy .sv-tr{opacity:.45}
#scanView .sv-no{flex:none;width:22px;height:20px;border-radius:10px;background:var(--hover);color:var(--ink2);font-size:11px;font-weight:600;line-height:20px;text-align:center;margin-top:3px;cursor:pointer}
#scanView .sv-item.on .sv-no{background:var(--accent);color:#fff}
#scanView .sv-txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
#scanView .sv-txt textarea{display:block;width:100%;box-sizing:border-box;resize:none;overflow:hidden;border:0;outline:0;background:transparent;color:var(--ink);font:inherit;line-height:1.55;padding:2px 4px;border-radius:6px}
#scanView .sv-txt textarea:focus{background:var(--hover)}
#scanView .sv-src{color:var(--ink2)!important;font-size:13px!important}
#scanView .sv-tr{font-size:14.5px!important}
#scanView .sv-list.only-tr .sv-src,#scanView .sv-list.only-src .sv-tr{display:none}
#scanView .sv-tools{flex:none;display:flex;flex-direction:column;gap:2px;opacity:0;transition:opacity .12s}
#scanView .sv-item:hover .sv-tools,#scanView .sv-item.on .sv-tools{opacity:1}
#scanView .sv-tools button{width:24px;height:22px;border-radius:6px;color:var(--ink3);font-size:13px;line-height:1}
#scanView .sv-tools button:hover{background:var(--hover);color:var(--ink)}
#scanView .sv-tb{flex:none;display:grid;grid-template-columns:repeat(6,1fr);gap:3px;padding:2px 10px 10px}
#scanView .sv-tb button{height:46px;border-radius:8px;color:var(--ink2);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;border:1px solid transparent}
#scanView .sv-tb button .ti{font-size:16px;line-height:1;height:17px;display:grid;place-items:center}
#scanView .sv-tb button .tl{font-size:10.5px;line-height:1;white-space:nowrap}
#scanView .sv-tb button:hover{background:var(--hover);color:var(--ink)}
#scanView .sv-tb button.on{background:var(--accent);color:#fff}
#scanView .sv-tb button.sv-ai .ti{font:800 12.5px/1 var(--sans,system-ui);letter-spacing:.02em}
#scanView.tool-text .sv-page:not(.orig){cursor:text}
#scanView .sv-ov .tp-txt>span{white-space:pre-wrap}
#scanView .sv-ov.editing{cursor:text;outline:1.5px dashed rgba(232,146,0,.95);overflow:visible;z-index:5}
#scanView .sv-ed{outline:0;min-width:1em;white-space:pre-wrap;cursor:text;caret-color:var(--accent)}
#scanView .sv-read{position:fixed;right:318px;top:66px;z-index:60;width:min(360px,calc(100% - 36px));background:var(--panel);border:1px solid var(--line);border-radius:12px;box-shadow:0 10px 32px rgba(0,0,0,.28);padding:10px;display:flex;flex-direction:column;gap:8px}
#scanView .sv-read-h{display:flex;align-items:center;font-size:13px}#scanView .sv-read-h .btn{height:26px;padding:0 8px}
#scanView .sv-read textarea{min-height:90px;resize:vertical;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);font:inherit;font-size:15px;line-height:1.6;padding:8px}
#scanView .sv-read-f{display:flex;gap:6px}#scanView .sv-read-f .btn{flex:1;height:32px;justify-content:center;font-size:12.5px}
#scanView .sv-menu{position:fixed;z-index:1000;min-width:220px;background:var(--panel);border:1px solid var(--line);border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.25);padding:4px;font-size:13px}
#scanView .sv-menu button{display:block;width:100%;text-align:left;padding:8px 10px;border-radius:6px;color:var(--ink)}
#scanView .sv-menu button:hover{background:var(--hover)}`;

function build(){
  document.head.appendChild(Object.assign(document.createElement('style'), { textContent: css }));
  el = document.createElement('div'); el.id = 'scanView'; el.hidden = true;
  el.innerHTML = `
    <div class="sv-top">
      <button class="btn ghost" data-sv="close" title="${L('뷰어를 닫고 첫 화면으로', 'Close the viewer')}">← ${L('나가기', 'Exit')}</button>
      <span class="sv-title" id="svTitle"></span>
      <span class="sv-sep"></span>
      <button class="btn ghost" data-sv="prev" title="${L('이전 쪽 (PageUp)', 'Previous page (PageUp)')}">‹</button>
      <input id="svPage" type="number" min="1"><span id="svCount"></span>
      <button class="btn ghost" data-sv="next" title="${L('다음 쪽 (PageDown)', 'Next page (PageDown)')}">›</button>
      <span class="sv-sep"></span>
      <button class="btn ghost" data-sv="fit" id="svFit"></button>
      <button class="btn ghost" data-sv="out" title="${L('작게 (−)', 'Zoom out (−)')}">−</button>
      <button class="btn ghost" data-sv="in" title="${L('크게 (+)', 'Zoom in (+)')}">＋</button>
      <button class="btn ghost" data-sv="compare" id="svCompare" title="${L('왼쪽에 원본, 오른쪽에 수정본을 나란히 (설정에서 기본값을 정합니다)', 'Original on the left, edited on the right')}">${L('원본 나란히', 'Original')}</button>
      <span class="sv-grow"></span>
      <span class="upd-slot"></span>
      <button class="btn ghost" data-sv="export" id="svExport" title="${L('번역을 얹고 그림을 그린 쪽을 PNG 그림으로 저장', 'Save pages with translations and drawings as PNG')}">${L('내보내기', 'Export')}</button>
      <button class="btn ghost" data-sv="editor" title="${L('문장을 목록으로 보며 고치는 화면. 돌아올 때는 위쪽 ‘만화 뷰어로 돌아가기’를 누르세요', 'Edit sentences as a list. To come back, press “Back to comic viewer” at the top')}">${L('문장 목록 화면', 'Sentence list')}</button>
    </div>
    <div class="sv-body">
      <aside class="sv-side sv-left">
        <div class="sv-ph">${L('번역', 'Translation')}</div>
        <div class="sv-trbox">
          <button class="btn primary" data-sv="trAll" id="svTrAll"></button>
          <div class="sv-row2">
            <button class="btn line" data-sv="trPage" id="svTrPage" title="${L('이 쪽의 미번역 글을 API로 번역', 'Translate untranslated text on this page with the API')}"></button>
            <button class="btn line" data-sv="trCopy" id="svTrCopy" title="${L('이 쪽의 글을 채팅 AI(Gemini·Claude·ChatGPT 등)에 복사해 붙여 넣어 번역', 'Translate this page by copying into a chat AI (Gemini, Claude, ChatGPT…)')}">${L('이 쪽 복사 번역', 'Copy-translate page')}</button>
          </div>
          <div class="sv-row2 sv-running"><span class="sv-run" id="svRun" hidden></span><button class="btn line" data-sv="stop" id="svStop" hidden>${L('번역 중지', 'Stop')}</button></div>
          <div class="sv-opts">
            <button class="btn ghost" data-sv="region" id="svRegion" title="${L('쪽 그림에서 마우스로 끌어 고른 곳의 글자를 읽어 텍스트로 보여 줍니다. 복사하거나 검색해 보세요. Esc로 끝', 'Drag over the page to read the text there, then copy or search it. Esc to stop')}">⬚ ${L('영역 글자 읽기', 'Read area text')}</button>
            <button class="btn ghost" data-sv="overlay" id="svOverlay" title="${L('번역문을 말풍선 자리에 얹어서 보기', 'Show translations over the speech bubbles')}">${L('말풍선에 번역 얹기', 'Translation in bubbles')}</button>
            <button class="btn ghost" data-sv="erase" id="svErase" title="${L('찾아낸 대사(말풍선 글자)를 지우기 모델로 자동으로 지우고 그 자리에 번역을 얹습니다. 끄면 흰 상자로 가립니다. 그림 위 배경 글자는 왼쪽 도구의 AI 지우개(J)로 직접 칠해 지우세요.', 'Automatically erase detected dialogue and place the translation there (off: cover with white boxes). Remove background lettering yourself with the AI eraser (J).')}">${L('대사 자동 지우기', 'Auto-erase dialogue')}</button>
            <span class="sv-erase" id="svEraseRun" hidden></span>
          </div>
        </div>
        <div class="sv-tabs">
          <button class="btn ghost" data-sv="show" data-v="both">${L('원문 + 번역', 'Both')}</button>
          <button class="btn ghost" data-sv="show" data-v="tr">${L('번역만', 'Translation')}</button>
          <button class="btn ghost" data-sv="show" data-v="src">${L('원문만', 'Source')}</button>
        </div>
        <div class="sv-list" id="svList"></div>
      </aside>
      <div class="sv-grip"></div>
      <div class="sv-stage" id="svStage"></div>
      <aside class="sv-right" id="svRight">
        <div class="sv-ph">${L('도구', 'Tools')}</div>
        <div class="sv-tb" id="svTools">
          <button data-tool="select" title="${L('고르기 — 글상자를 눌러 고르고, 끌어 옮기고, 두 번 눌러 글을 고칩니다 (V)', 'Select — click a text box, drag to move, double-click to edit (V)')}"><span class="ti">↖</span><span class="tl">${L('고르기', 'Select')}</span></button>
          <button data-tool="text" title="${L('글자 — 쪽을 누르거나 끌어서 새 글상자, 글상자를 누르면 바로 고치기 (T)', 'Text — click or drag on the page for a new text box; click a box to edit it (T)')}"><span class="ti"><b>T</b></span><span class="tl">${L('글자', 'Text')}</span></button>
          <button data-tool="pen" title="${L('펜 (B)', 'Pen (B)')}"><span class="ti">✎</span><span class="tl">${L('펜', 'Pen')}</span></button>
          <button data-tool="erase" title="${L('지우개 — 그림 레이어에 그린 것을 지웁니다 (E)', 'Eraser — erases what was drawn on a drawing layer (E)')}"><span class="ti">⌫</span><span class="tl">${L('지우개', 'Eraser')}</span></button>
          <button data-tool="pick" title="${L('스포이드 — 쪽의 색을 펜 색으로 (I, 펜에서 Alt+누르기)', 'Eyedropper (I, or Alt+click with the pen)')}"><span class="ti">◉</span><span class="tl">${L('스포이드', 'Picker')}</span></button>
          <button data-tool="heal" class="sv-ai" title="${L('AI 지우개 — 지울 곳(배경 글자 등)을 칠하면 둘레 그림으로 메웁니다 (J). Ctrl+Z 되돌리기', 'AI eraser — paint over what to remove; it is filled from the surrounding art (J)')}"><span class="ti">AI</span><span class="tl">${L('AI 지우개', 'AI eraser')}</span></button>
        </div>
        <div id="svPenWrap"><div class="sv-ph">${L('도구 설정', 'Tool options')}</div><div id="svPen"></div></div>
        <div class="sv-ph">${L('글자', 'Character')}</div>
        <div id="svType"></div>
        <div class="sv-note" id="svTypeOff">${L('말풍선에 번역을 얹으면 글꼴·크기·색을 여기서 바꿉니다.', 'Turn on “Translation in bubbles” to style text here.')}<br><button class="btn line" data-sv="overlay">${L('말풍선에 번역 얹기', 'Translation in bubbles')}</button></div>
        <div class="sv-ph">${L('레이어', 'Layers')}</div>
        <div id="svLayers"></div>
      </aside>
    </div>`;
  document.body.appendChild(el);
  el.addEventListener('click', onClick);
  el.addEventListener('input', e => { if (e.target.tagName === 'TEXTAREA') grow(e.target); });
  el.addEventListener('change', e => {
    if (e.target.id === 'svPage') return goTo(pages()[Math.round(+e.target.value) - 1] ?? page);
    if (e.target.tagName === 'TEXTAREA') commitField(e.target);
  });
  el.addEventListener('focusin', e => { const it = e.target.closest?.('.sv-item'); if (it) select(+it.dataset.i, false); });
  $('#svStage', el).addEventListener('wheel', onWheel, { passive: false });
  $('#svStage', el).addEventListener('mousedown', onStageDown);
  $('#svStage', el).addEventListener('dblclick', e => { const o = e.target.closest('.sv-ov'); if (o && !o.classList.contains('editing') && (tool === 'select' || tool === 'text')) { select(+o.dataset.i, true); editInline(+o.dataset.i); } });
  typeBar = NS.Type?.bar($('#svType', el), typeCtx);
  if (NS.Draw) {
    NS.Draw.attach(drawHooks); NS.Draw.attachPanel($('#svLayers', el)); NS.Draw.attachBar($('#svPen', el));
    $('#svTools', el).addEventListener('click', e => { const b = e.target.closest('[data-tool]'); if (b) setTool(b.dataset.tool); });
    $('#svStage', el).addEventListener('pointermove', e => { const w = e.target.closest?.('.sv-page:not(.orig)'); if (w) NS.Draw.cursor(e, w, tool); else NS.Draw.hideCursor(); });
    $('#svStage', el).addEventListener('pointerleave', () => NS.Draw.hideCursor());
  }
  $('.sv-grip', el).addEventListener('mousedown', e => {
    e.preventDefault();
    const x0 = $('.sv-left', el).getBoundingClientRect().left;
    const move = ev => { st.side = Math.round(Math.min(innerWidth * 0.45, Math.max(260, ev.clientX - x0))); layout(); };
    const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); save(); layout(true); };
    addEventListener('mousemove', move); addEventListener('mouseup', up);
  });
  addEventListener('resize', () => { if (open) layout(true); });
  addEventListener('keydown', onKey, true);
  setInterval(tick, 300);
}

// ---------- 프로젝트 읽기 ----------
const state = () => api.state();
const proj = () => state().proj;
const scan = () => proj()?.scan?.L ? proj().scan : null;
const segs = () => proj().segs;
const isManga = () => scan()?.mode === 'manga';
function pages(){
  const sc = scan(); if (!sc) return [];
  let [a, b] = sc.pages || [];
  if (!a) { const ns = sc.L.map(l => l[0]); a = Math.min(...ns); b = Math.max(...ns); }
  return Array.from({ length: Math.max(1, b - a + 1) }, (_, i) => a + i);
}
// 쪽 번호 → 그 쪽의 문장 번호들. 줄 정보가 없는 문장(교정 화면에서 나눈 문장 등)은 앞 문장의 쪽을 따른다
function index(){
  const sc = scan(), m = new Map(); let pg = pages()[0];
  segs().forEach((x, i) => { if (x.ln && sc.L[x.ln[0]]) pg = sc.L[x.ln[0]][0]; if (!m.has(pg)) m.set(pg, []); m.get(pg).push(i); });
  return m;
}
const itemsHere = () => index().get(page) || [];
const linesOf = i => segs()[i]?.ln || null;
const pageOfSeg = i => { for (const [pg, list] of index()) if (list.includes(i)) return pg; return 0; };

// ---------- 열기 · 닫기 ----------
function show(){
  if (!api || !scan()) return false;
  if (!el) build();
  const p = proj();
  if (projId !== p.id) { closeSrc(); projId = p.id; page = 0; sel = -1; }
  open = true; el.hidden = false; listKey = topKey = '';
  const us = $('.upd-slot', el); if (us) us.innerHTML = api.updPill?.() || '';
  const rec = [{ id: p.id, mode: p.scan.mode || 'book', ts: Date.now() }, ...(NS._prefs().recent || []).filter(r => r.id !== p.id)].slice(0, 12);
  NS._setPrefs({ recent: rec, seen: { ...(NS._prefs().seen || {}), [p.id]: p.scan.mode || 'book' } });
  const a = state().active;
  if (!page) page = (a > 0 && pageOfSeg(a)) || pages()[0];
  layout(); draw();
  return true;
}
async function hide(then){
  if (!open) return;
  finishEdit(true); document.activeElement?.blur?.();               // 고치던 칸을 먼저 반영
  const keep = sel;
  open = false; el.hidden = true; cur = null;
  if (then === 'home') { closeSrc(); projId = null; await api.home(); }
  else if (then === 'editor') { api.render(); if (keep >= 0) api.focusSeg(keep, false); }
}
function closeSrc(){ srcP?.then(s => s.close()).catch(() => {}); srcP = srcFor = null; for (const c of [...cache.values(), ...erased.values()]) c.width = c.height = 0; cache.clear(); erased.clear(); NS.Manga?.stopEraser?.(); }
function getSrc(){
  const p = proj();
  if (srcP && srcFor === p.id) return srcP;
  closeSrc(); srcFor = p.id;
  return srcP = NS._source(p);
}
async function pageCanvas(no){
  if (cache.has(no)) { const c = cache.get(no); cache.delete(no); cache.set(no, c); return c; }
  const sp = getSrc(), forId = srcFor, c = await (await sp).canvas(no, { max: VIEW_SIDE });
  if (srcFor !== forId) { c.width = c.height = 0; throw new Error('stale'); }
  cache.set(no, c);
  while (cache.size > 4) { const [k, old] = cache.entries().next().value; if (old !== cur) old.width = old.height = 0; cache.delete(k); }
  return c;
}

// ---------- 그리기 ----------
function layout(redraw){
  if (!el) return;
  $('.sv-left', el).style.width = Math.min(st.side, Math.round(innerWidth * 0.45)) + 'px';
  $('#svRight', el).hidden = !isManga();
  $('#svFit', el).textContent = st.fit === 'width' ? L('폭 맞춤', 'Fit width') : st.fit === 'height' ? L('높이 맞춤', 'Fit height') : L('쪽 맞춤', 'Fit page');
  $('#svFit', el).title = L('누를 때마다 쪽 맞춤 → 폭 맞춤 → 높이 맞춤', 'Cycles: fit page → fit width → fit height');
  $('#svOverlay', el).classList.toggle('on', !!st.overlay);
  $('#svOverlay', el).hidden = !isManga();
  $('#svTypeOff', el).hidden = !!st.overlay || !NS.Type;
  $('#svCompare', el).classList.toggle('on', compareOn()); $('#svRegion', el).hidden = !isManga();
  $('#svRegion', el).classList.toggle('on', regionMode); el.classList.toggle('region', regionMode);
  $('#svErase', el).hidden = !isManga(); $('#svErase', el).classList.toggle('on', !!(st.erase && st.overlay));
  $('#svType', el).hidden = !(isManga() && st.overlay && NS.Type);
  $('#svPenWrap', el).hidden = !(tool === 'pen' || tool === 'erase' || tool === 'pick' || tool === 'heal');
  $('#svTools', el).hidden = !isManga() || !NS.Draw; $('#svExport', el).hidden = !isManga() || !NS.Draw;
  el.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === tool));
  for (const t of ['select', 'text', 'pen', 'erase', 'pick', 'heal']) el.classList.toggle('tool-' + t, tool === t && isManga());
  NS.Draw?.renderBar(); NS.Draw?.renderPanel();
  el.querySelectorAll('[data-sv="show"]').forEach(b => b.classList.toggle('on', b.dataset.v === st.show));
  const list = $('#svList', el); list.classList.toggle('only-tr', st.show === 'tr'); list.classList.toggle('only-src', st.show === 'src');
  if (redraw) { sizePage(); drawBoxes(); list.querySelectorAll('textarea').forEach(grow); }
  const stg = $('#svStage', el); stg.classList.toggle('pan', stg.scrollWidth > stg.clientWidth + 1 || stg.scrollHeight > stg.clientHeight + 1);
}
function sizePage(){
  const stage = $('#svStage', el), wraps = stage ? [...stage.querySelectorAll('.sv-page')] : []; if (!wraps.length || !cur) return;
  const n = wraps.length, W = (stage.clientWidth - 28 - (n - 1) * 14) / n, H = stage.clientHeight - 28, ar = cur.width / cur.height;
  let w, h;
  if (st.fit === 'width') { w = W * st.zoom; h = w / ar; }
  else if (st.fit === 'height') { h = H * st.zoom; w = h * ar; }
  else { h = H; w = h * ar; if (w > W) { w = W; h = w / ar; } w *= st.zoom; h *= st.zoom; }
  for (const wrap of wraps) { wrap.style.width = Math.max(80, Math.round(w)) + 'px'; wrap.style.height = Math.max(80, Math.round(h)) + 'px'; }
}
// 원본 나란히 보기: 설정(기본 끔)을 따르고, 뷰어의 ‘원본’ 버튼으로 이번만 바꿀 수 있다
let compareOverride = null, regionMode = false;
const compareOn = () => compareOverride ?? !!api?.settings?.scanCompare;
async function draw(){
  const my = ++seq, stage = $('#svStage', el), sc = scan(); if (!sc) return;
  listKey = topKey = ''; syncTop(); syncList();
  let c;
  try { c = await pageCanvas(page); }
  catch (e) {
    if (my !== seq || e.message === 'stale') return;
    const what = sc.kind === 'img' ? L('원본 그림 파일을 찾을 수 없습니다.', 'The original images cannot be found.') : L('원본 PDF를 찾을 수 없습니다.', 'The original PDF cannot be found.');
    cur = null; closeSrc();
    stage.innerHTML = `<div class="sv-msg">${what}<br><small>${api.esc(sc.path || sc.files?.[0] || sc.name || '')}</small><br><br><button class="btn line" data-sv="relink">${L('원본 파일 다시 찾기', 'Locate the original')}</button><br><small>${L('글과 번역은 그대로 볼 수 있습니다.', 'Text and translations are still available.')}</small></div>`;
    return;
  }
  if (my !== seq) return;
  cur = c;
  const wrap = document.createElement('div'); wrap.className = 'sv-page';
  const layer = document.createElement('div'); layer.className = 'sv-layer';
  wrap.append(c, layer);
  if (compareOn()) {
    const left = document.createElement('div'); left.className = 'sv-page orig';
    const oc = document.createElement('canvas'); oc.width = c.width; oc.height = c.height; oc.getContext('2d').drawImage(c, 0, 0);
    left.append(oc, Object.assign(document.createElement('span'), { className: 'sv-tag', textContent: L('원본', 'Original') }));
    wrap.append(Object.assign(document.createElement('span'), { className: 'sv-tag', textContent: L('수정본', 'Edited') }));
    stage.replaceChildren(left, wrap);
  } else stage.replaceChildren(wrap);
  stage.classList.toggle('cmp', compareOn()); stage.scrollTop = 0; stage.scrollLeft = sc.rtl ? stage.scrollWidth : 0;
  if (isManga()) NS.Draw?.mount(wrap, page, c);
  sizePage(); drawBoxes();
  showErased(my);
  // 다음 쪽을 미리 그려 둔다
  const ps = pages(), nx = ps[ps.indexOf(page) + 1];
  if (nx && !cache.has(nx)) setTimeout(() => { if (open && my === seq) pageCanvas(nx).catch(() => {}); }, 150);
}
// ---------- 원래 글자 지우기 ----------
// 이 쪽 말풍선들의 상자 (그림 픽셀 좌표)와, 상자가 바뀌면(글 빼기 등) 다시 지우도록 쓰는 열쇠
// 직접 만든 글상자(free)는 원래 글자가 아니므로 지우지 않는다 (그 밑의 그림이 지워지면 안 된다)
function pageBoxes(c, pg = page){
  const sc = scan(), s = segs(), boxes = [];
  for (const i of index().get(pg) || []) { const ln = s[i].ln; if (!ln || s[i].free) continue; for (let j = ln[0]; j <= ln[1]; j++) { const b = sc.L[j]; if (b && b[0] === pg) boxes.push([b[1] / 1000 * c.width, b[2] / 1000 * c.height, b[3] / 1000 * c.width, b[4] / 1000 * c.height]); } }
  return { boxes, key: pg + ':' + c.width + 'x' + c.height + ':' + boxes.map(b => b.map(Math.round).join(',')).join(';') };
}
const cleanShown = () => !!$('.sv-page canvas.erased', el);
const eraseJobs = new Map();   // 지우는 중인 쪽 (같은 쪽을 두 번 지우지 않도록)
async function showErased(my){
  if (!(st.overlay && st.erase && isManga()) || !cur) return;
  const c = cur, { boxes, key } = pageBoxes(c); if (!boxes.length) return;
  let ec = erased.get(key);
  if (!ec) {
    if (!eraseUrls) {
      eraseUrls = await NS.Manga.ensureModels(['ocr', 'erase'], L('말풍선의 원래 글자를 지우고 그 자리에 번역을 얹으려면 지우기 모델이 필요합니다. (만화로 학습한 LaMa — 그림 위 글자도 배경을 되살려 지웁니다)', 'To erase the original lettering and place the translation there, the erasing model is needed (LaMa trained on manga).'));
      if (!eraseUrls) { st.erase = false; save(); layout(true); drawBoxes(); return; }
    }
    if (my !== seq) return;
    let job = eraseJobs.get(key);
    if (!job) {
      const run = $('#svEraseRun', el); erasing++; run.hidden = false; run.textContent = L('원래 글자 지우는 중…', 'Erasing the lettering…');
      job = NS.Manga.erasePage(c, boxes, eraseUrls).then(r => {
        const out = document.createElement('canvas'); out.width = r.bitmap.width; out.height = r.bitmap.height;
        out.getContext('2d').drawImage(r.bitmap, 0, 0); r.bitmap.close?.();
        out.className = 'erased'; out.dataset.info = JSON.stringify({ flat: r.flat, ai: r.ai, ms: r.ms, ep: r.ep });
        erased.set(key, out);
        while (erased.size > 6) { const [k, old] = erased.entries().next().value; old.width = old.height = 0; erased.delete(k); }
        return out;
      }).finally(() => { eraseJobs.delete(key); if (!--erasing) run.hidden = true; });
      eraseJobs.set(key, job);
    }
    try { ec = await job; }
    catch (e) { if (my === seq) api.toast(L('글자를 지우지 못했습니다: ', 'Could not erase: ') + api.esc(e.message), 'err', 6000); return; }
  }
  if (my !== seq || cur !== c || !(st.overlay && st.erase)) return;
  const wrap = $('.sv-page:not(.orig)', el); const old = wrap?.querySelector('canvas:not(.dl)'); if (!old) return;
  if (old !== ec) wrap.replaceChild(ec, old);
  NS.Draw?.syncCanvases(); NS.Draw?.renderPanel();
  drawBoxes();
}
// ---------- 영역 번역: 끌어 고른 곳을 읽어 목록에 넣고 바로 번역 ----------
// 쪽 그림 위에서 누르기: 영역 고르기 / 고른 칸 옮기기·크기 바꾸기 / 확대한 그림 끌어서 보기
let dragged = false;
function onStageDown(e){
  if (e.target.closest('.sv-ov.editing')) return;          // 글을 고치는 중: 커서 옮기기·글자 고르기
  if (regionMode && e.button === 0) return onRegionDown(e);
  const stage = $('#svStage', el);
  const pw = e.button === 0 && !compareOrig(e) ? e.target.closest('.sv-page') : null;
  if (pw && isManga() && NS.Draw) {
    if (tool === 'pen' && e.altKey) return NS.Draw.down(e, pw, 'pick');
    if (tool === 'pen' || tool === 'erase' || tool === 'pick' || tool === 'heal') return NS.Draw.down(e, pw, tool);
    if (tool === 'text') {
      const o = e.target.closest('.sv-ov');
      if (o) { e.preventDefault(); select(+o.dataset.i, true); return editInline(+o.dataset.i); }
      return onTextDown(e, pw);
    }
  }
  const ov = e.target.closest('.sv-ov.on'), rh = e.target.closest('.sv-rh');
  if (e.button === 0 && ov && !compareOrig(e) && tool === 'select') return onBoxDrag(e, ov, !!rh);
  // 끌어서 보기: 왼쪽 버튼(조금 움직이면) 또는 가운데 버튼
  if (e.button !== 0 && e.button !== 1) return;
  if (e.button === 0 && e.target.closest('.sv-msg, button, input')) return;
  if (stage.scrollWidth <= stage.clientWidth + 1 && stage.scrollHeight <= stage.clientHeight + 1) return;
  if (e.button === 1) e.preventDefault();
  const x0 = e.clientX, y0 = e.clientY, sl = stage.scrollLeft, stp = stage.scrollTop; let on = false;
  const move = ev => {
    if (!on && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
    on = true; stage.classList.add('panning');
    stage.scrollLeft = sl - (ev.clientX - x0); stage.scrollTop = stp - (ev.clientY - y0);
  };
  const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); stage.classList.remove('panning'); if (on) dragged = true; setTimeout(() => { dragged = false; }, 0); };
  addEventListener('mousemove', move); addEventListener('mouseup', up);
}
const compareOrig = e => !!e.target.closest('.sv-page.orig');
// 고른 번역 칸 옮기기(본체) · 크기 바꾸기(오른쪽 아래 손잡이). 손을 떼면 되돌리기 한 번으로 기록
function onBoxDrag(e, o, resize){
  e.preventDefault(); e.stopPropagation();
  const layer = o.parentElement, r = layer.getBoundingClientRect(), i = +o.dataset.i, x = segs()[i];
  const k = v => Math.round(v * 1000);
  // 글자에 맞춰 넓혀 보인 칸은 옮길 때 원래 칸(bx) 기준으로 (크기 바꾸기는 보이는 칸에서 시작)
  const g0 = !resize && o.dataset.b0 ? JSON.parse(o.dataset.b0) : null;
  const b0 = g0 ? [k(g0[0]), k(g0[1]), k(g0[0] + g0[2]), k(g0[1] + g0[3])] : [k(o.offsetLeft / r.width), k(o.offsetTop / r.height), k((o.offsetLeft + o.offsetWidth) / r.width), k((o.offsetTop + o.offsetHeight) / r.height)];
  const x0 = e.clientX, y0 = e.clientY; let nb = null;
  const move = ev => {
    const dx = k((ev.clientX - x0) / r.width), dy = k((ev.clientY - y0) / r.height);
    if (!nb && Math.abs(dx) + Math.abs(dy) < 3) return;
    if (resize) nb = [b0[0], b0[1], Math.max(b0[0] + 15, Math.min(1000, b0[2] + dx)), Math.max(b0[1] + 15, Math.min(1000, b0[3] + dy))];
    else { const w = b0[2] - b0[0], h = b0[3] - b0[1], nx = Math.max(-w / 2, Math.min(1000 - w / 2, b0[0] + dx)), ny = Math.max(-h / 2, Math.min(1000 - h / 2, b0[1] + dy)); nb = [nx, ny, nx + w, ny + h]; }
    Object.assign(o.style, { left: nb[0] / 10 + '%', top: nb[1] / 10 + '%', width: (nb[2] - nb[0]) / 10 + '%', height: (nb[3] - nb[1]) / 10 + '%' });
    delete o.dataset.b0;
    if (resize) fitOv(o, r.width); else { const rh = o.querySelector('.sv-rh'); rh?.remove(); growToText(o); if (rh) o.append(rh); }
  };
  const up = () => {
    removeEventListener('mousemove', move); removeEventListener('mouseup', up);
    if (!nb) return;
    dragged = true; setTimeout(() => { dragged = false; }, 0);
    api.commit(resize ? L('칸 크기', 'Resize box') : L('칸 옮기기', 'Move box'), tx => tx.set(i, { bx: nb.map(Math.round) }), x.id);
    drawBoxes();
  };
  addEventListener('mousemove', move); addEventListener('mouseup', up);
}
function onRegionDown(e){
  const wrap = e.target.closest('.sv-page');
  if (!regionMode || !wrap || e.button !== 0 || !isManga()) return;
  e.preventDefault();
  const r = wrap.getBoundingClientRect(), box = document.createElement('div'); box.className = 'sv-sel'; wrap.append(box);
  const x0 = e.clientX - r.left, y0 = e.clientY - r.top; let x1 = x0, y1 = y0;
  const put = () => Object.assign(box.style, { left: Math.min(x0, x1) + 'px', top: Math.min(y0, y1) + 'px', width: Math.abs(x1 - x0) + 'px', height: Math.abs(y1 - y0) + 'px' });
  const move = ev => { x1 = Math.min(r.width, Math.max(0, ev.clientX - r.left)); y1 = Math.min(r.height, Math.max(0, ev.clientY - r.top)); put(); };
  const up = () => {
    removeEventListener('mousemove', move); removeEventListener('mouseup', up); box.remove();
    if (Math.abs(x1 - x0) < 6 || Math.abs(y1 - y0) < 6) return;
    const k = v => Math.round(v * 1000);
    regionTranslate([k(Math.min(x0, x1) / r.width), k(Math.min(y0, y1) / r.height), k(Math.max(x0, x1) / r.width), k(Math.max(y0, y1) / r.height)]);
  };
  put(); addEventListener('mousemove', move); addEventListener('mouseup', up);
}
async function regionTranslate(rb){
  const c = cur, pg = page, p = proj(); if (!c) return;
  const lang = p.srcLang;
  // 1) 고른 곳을 잘라 낸다 (가장자리가 잘리지 않게 조금 넓혀서)
  const W = c.width, H = c.height, pad = 0.01;
  const sx = Math.max(0, Math.floor((rb[0] / 1000 - pad) * W)), sy = Math.max(0, Math.floor((rb[1] / 1000 - pad) * H));
  const sw = Math.min(W, Math.ceil((rb[2] / 1000 + pad) * W)) - sx, sh = Math.min(H, Math.ceil((rb[3] / 1000 + pad) * H)) - sy;
  const crop = document.createElement('canvas'); crop.width = sw; crop.height = sh;
  crop.getContext('2d').drawImage(c, sx, sy, sw, sh, 0, 0, sw, sh);
  const run = $('#svEraseRun', el); run.hidden = false; run.textContent = L('고른 곳을 읽는 중…', 'Reading the area…');
  let text = '';
  try {
    if (lang === 'ja') {          // 일본어: 만화 글씨로 학습한 manga-ocr
      const urls = await NS.Manga.ensureModels(['ocr'], L('고른 곳의 일본어를 읽으려면 만화 인식 모델이 필요합니다.', 'Reading Japanese needs the comic OCR models.'));
      if (!urls) return;
      const r = await NS.Manga.readCrop(crop, urls); text = r.text;
    } else {                      // 그 밖의 언어: Tesseract (CJK 는 세로로 긴 곳이면 세로쓰기로)
      const codes = NS._tess.codes[lang]; if (!codes) throw new Error(L('이 언어는 글자 인식을 지원하지 않습니다.', 'OCR is not available for this language.'));
      const code = codes[1] && sh > sw * 1.3 ? codes[1] : codes[0];
      const t = await NS._tess.makeWorker(code);
      try { await t.setParameters({ tessedit_pageseg_mode: '6' }); const big = document.createElement('canvas'), k = Math.min(3, Math.max(1, 900 / Math.max(sw, sh)));
        big.width = Math.round(sw * k) + 32; big.height = Math.round(sh * k) + 32; const x = big.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, big.width, big.height); x.drawImage(crop, 16, 16, sw * k, sh * k);
        const { data } = await t.recognize(big); text = NS.Manga.tidy(data.text, /^(ja|zh)/.test(lang)); }
      finally { await t.terminate().catch(() => {}); }
    }
  } catch (e) { api.toast(L('읽지 못했습니다: ', 'Could not read: ') + api.esc(e.message), 'err', 6000); return; }
  finally { run.hidden = !erasing; if (erasing) run.textContent = L('원래 글자 지우는 중…', 'Erasing the lettering…'); }
  if (proj() !== p) return;
  // 2) 읽은 글을 텍스트로 보여 준다 (번역·목록 추가 없이: 복사하거나 검색해 보도록)
  showReadText(text, rb);
}
function showReadText(text, rb){
  $('.sv-read', el)?.remove();
  const box = document.createElement('div'); box.className = 'sv-read';
  box.innerHTML = `<div class="sv-read-h"><b>${L('읽은 글자', 'Text in the area')}</b><span class="sv-grow"></span><button class="btn ghost" data-rd="x" title="${L('닫기 (Esc)', 'Close (Esc)')}">✕</button></div>
    <textarea spellcheck="false" placeholder="${L('글자를 찾지 못했습니다. 직접 적어도 됩니다.', 'No text found. You can type it here.')}">${api.esc(text)}</textarea>
    <div class="sv-read-f"><button class="btn line" data-rd="copy">${L('복사', 'Copy')}</button><button class="btn line" data-rd="web">${L('웹에서 검색', 'Search the web')}</button><button class="btn line" data-rd="dict">${L('사전에서 찾기', 'Dictionary')}</button></div>`;
  $('#svStage', el).appendChild(box);
  const ta = $('textarea', box); ta.focus(); ta.select();
  const q = () => (ta.value.substring(ta.selectionStart, ta.selectionEnd) || ta.value).trim();
  box.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); box.remove(); } });
  box.addEventListener('mousedown', e => e.stopPropagation());
  box.addEventListener('click', async e => {
    const k = e.target.closest('[data-rd]')?.dataset.rd; if (!k) return;
    if (k === 'x') return box.remove();
    const t = q(); if (!t) return;
    if (k === 'copy') { try { if (api.Native?.clipWrite) await api.Native.clipWrite(t); else await navigator.clipboard.writeText(t); api.toast(L('복사했습니다.', 'Copied.'), 'ok', 1500); } catch {} return; }
    // 검색은 누를 때만, 기본 브라우저로 연다
    const url = k === 'web' ? 'https://www.google.com/search?q=' + encodeURIComponent(t) : 'https://dict.naver.com/search.dict?query=' + encodeURIComponent(t);
    if (api.Native?.openExternal) api.Native.openExternal(url); else window.open(url);
  });
}
const boxStyle = (b, grow = 0) => `left:${b[1] / 10 - grow}%;top:${b[2] / 10 - grow}%;width:${(b[3] - b[1]) / 10 + grow * 2}%;height:${(b[4] - b[2]) / 10 + grow * 2}%`;
// 그 쪽 글상자들의 HTML (화면에도, 내보내기에도 쓴다)
function boxesHTML(pg, selI, forExport){
  const sc = scan(), items = index().get(pg) || [], s = segs(); let html = '';
  const T = NS.Type;
  let stamped = false;
  if (isManga()) {
    items.forEach((i, k) => {
      const x = s[i], b = x.ln && sc.L[x.ln[0]]; if (!b || b[0] !== pg) return;
      if (x.hv && st.overlay) return;                     // 레이어 목록에서 숨긴 글상자
      const on = i === selI ? ' on' : '';
      const text = x.t.trim(), clean = st.overlay && (x.free || st.erase || (!forExport && cleanShown()));   // 글자 지우기를 켰으면 번역 칸은 늘 투명
      if (forExport && !text) return;
      if (st.overlay && (text || clean)) {
        // 처음 얹는 칸은 ‘지금 글자 설정’으로 시작한다 (그 뒤 설정을 바꿔도 이 칸은 그대로)
        if (T && !x.fx && text) { x.fx = T.cur(); stamped = true; }
        const box = x.bx ? `left:${x.bx[0] / 10}%;top:${x.bx[1] / 10}%;width:${(x.bx[2] - x.bx[0]) / 10}%;height:${(x.bx[3] - x.bx[1]) / 10}%` : boxStyle(b, 1.8);
        html += `<div class="sv-ov${clean ? ' clean' : ''}${text ? '' : ' src'}${on}" data-i="${i}" style="${box}">${T ? T.textHTML(text || x.s) : api.esc(text || x.s)}${on ? '<i class="sv-rh" title="' + api.esc(L('끌어서 칸 크기 바꾸기', 'Drag to resize')) + '"></i>' : ''}</div>`;
      }
      else if (!forExport) html += `<div class="sv-box${on}" data-i="${i}" style="${boxStyle(b, 0.6)}"><span class="sv-badge" style="${sc.rtl ? 'right' : 'left'}:-13px">${k + 1}</span></div>`;
    });
  } else if (!forExport) {
    const ln = selI >= 0 ? linesOf(selI) : null;
    if (ln) for (let j = ln[0]; j <= ln[1]; j++) { const b = sc.L[j]; if (b && b[0] === pg) html += `<div class="sv-hl" style="${boxStyle(b, 0.35)}"></div>`; }
  }
  if (stamped) api.touch?.();
  return html;
}
function drawBoxes(){
  const layer = $('.sv-layer', el), sc = scan(); if (!layer || !sc) return;
  if (editing) return;                                     // 글을 고치는 동안에는 다시 그리지 않는다
  layer.innerHTML = boxesHTML(page, sel);
  const pw = layer.clientWidth || 800;
  layer.querySelectorAll('.sv-ov').forEach(o => fitOv(o, pw));
  NS.Draw?.renderPanel();
}
// 글자 설정을 입히고, 크기가 ‘자동’(0)이면 칸에 들어가도록 글자 크기를 맞춘다
// k: 내보낼 때 화면보다 큰 그림이면 그 배율 (자동 크기의 위·아래 한계도 같은 비율로)
function fitOv(o, pw, style, k = 1){
  const x = segs()[+o.dataset.i], T = NS.Type;
  const stl = style || (T ? T.styleOf(x) : null);
  if (stl) T.applyCss(o, stl, pw);
  // 고른 칸의 크기 손잡이는 칸 밖으로 삐져나와 있어서, 재는 동안 떼어 둔다 (안 그러면 늘 ‘넘친다’고 보고 글자를 끝까지 줄였다)
  if (o.dataset.b0) {                                     // 전에 글자에 맞춰 넓힌 칸이면 원래 칸으로 되돌린 뒤 다시 잰다
    const g = JSON.parse(o.dataset.b0); delete o.dataset.b0; o.classList.remove('grown');
    Object.assign(o.style, { left: g[0] * 100 + '%', top: g[1] * 100 + '%', width: g[2] * 100 + '%', height: g[3] * 100 + '%' });
  }
  const rh = o.querySelector('.sv-rh'); rh?.remove();
  try { if (!stl?.z) autoSize(o, k); growToText(o); } finally { if (rh) o.append(rh); }
}
// 글자가 칸보다 크면 칸을 글자에 맞춰 넓힌다 (클립 스튜디오의 글상자처럼 글자가 잘리지 않게).
// 저장된 칸(bx)은 그대로 두고 화면·내보내기에서만 넓히므로, 글자를 줄이면 원래 칸으로 돌아온다
function growToText(o){
  const t = o.querySelector('.tp-txt') || o.firstElementChild, host = o.offsetParent; if (!t || !host) return;
  const sw = [...t.children].reduce((m, c) => Math.max(m, parseFloat(getComputedStyle(c).webkitTextStrokeWidth) || 0), 0);
  const pad = 3 + sw / 2, W = host.clientWidth, H = host.clientHeight;
  const over = () => {
    const or = o.getBoundingClientRect(), tr = t.getBoundingClientRect();
    return { x: Math.max(0, or.left - tr.left + pad, tr.right - or.right + pad), y: Math.max(0, or.top - tr.top + pad, tr.bottom - or.bottom + pad), ok: tr.width > 0 && tr.height > 0 };
  };
  let ov = over(); if (!ov.ok || ov.x + ov.y < 1) return;
  if (!o.dataset.b0) o.dataset.b0 = JSON.stringify([o.offsetLeft / W, o.offsetTop / H, o.offsetWidth / W, o.offsetHeight / H]);
  const set = (l, tp, w, h) => Object.assign(o.style, { left: l / W * 100 + '%', top: tp / H * 100 + '%', width: w / W * 100 + '%', height: h / H * 100 + '%' });
  // 줄이 넘치면 먼저 줄 방향으로 넓혀(가로쓰기는 옆으로, 세로쓰기는 아래로) 줄 수를 줄인다. 너무 길쭉한 탑이 되지 않게
  const vert = getComputedStyle(o).writingMode.startsWith('vertical');
  const L0 = o.offsetLeft, T0 = o.offsetTop, W0 = o.offsetWidth, H0 = o.offsetHeight;
  let w = W0, h = H0;
  for (let n = 0; n < 24; n++) {
    const cross = vert ? ov.x : ov.y;                   // 줄이 쌓이는 쪽으로 넘친 양
    if (cross < 1) break;
    const lim = vert ? Math.min(H * 0.9, H0 * 3) : Math.min(W * 0.9, W0 * 3);
    if (vert) { if (h >= lim) break; h = Math.min(lim, h * 1.12); } else { if (w >= lim) break; w = Math.min(lim, w * 1.12); }
    set(L0 - (w - W0) / 2, T0 - (h - H0) / 2, w, h); ov = over();
  }
  // 남은 넘침은 양쪽으로 똑같이 넓힌다 (가운데 맞춤이라 양쪽으로 똑같이 넘치므로 글자가 칸 한가운데 온다)
  set(o.offsetLeft - ov.x, o.offsetTop - ov.y, o.offsetWidth + 2 * ov.x, o.offsetHeight + 2 * ov.y);
  o.classList.add('grown');
}
function autoSize(o, k){
  const top = Math.min(26 * k, Math.max(10 * k, o.clientHeight * 0.2)), over = () => o.scrollHeight > o.clientHeight + 1 || o.scrollWidth > o.clientWidth + 1;
  const fit = min => { let fs = top; o.style.fontSize = fs + 'px'; while (fs > min && over()) { fs -= k; o.style.fontSize = fs + 'px'; } return !over(); };
  o.style.overflowWrap = 'normal';                       // 먼저 낱말을 쪼개지 않고 맞춰 보고, 안 되면 쪼갠다
  if (!fit(11 * k)) { o.style.overflowWrap = 'anywhere'; fit(8 * k); }
}

// ---------- 도구 (왼쪽 막대): 고르기 · 글자 · 펜 · 지우개 · 스포이드 ----------
let tool = 'select', prevTool = 'select';
function setTool(t){
  if (t === tool) return;
  finishEdit(true);
  if (t !== 'pick') prevTool = t;
  tool = t;
  if ((t === 'text' || t === 'select') === false && !st.overlay) {}       // 그림 도구는 번역 얹기와 상관없이 쓴다
  if (t === 'text' && !st.overlay) { st.overlay = true; save(); layout(true); draw(); return; }
  layout(); NS.Draw?.hideCursor();
}
// ---------- 글자 도구: 쪽에서 바로 글 쓰기·고치기 (포토샵·클립 스튜디오처럼) ----------
let editing = null;            // { i, o, ed, rb }
function onTextDown(e, wrap){
  e.preventDefault();
  finishEdit(true);
  const r = wrap.getBoundingClientRect(), x0 = e.clientX - r.left, y0 = e.clientY - r.top; let x1 = x0, y1 = y0;
  const box = document.createElement('div'); box.className = 'sv-sel'; wrap.append(box);
  const put = () => Object.assign(box.style, { left: Math.min(x0, x1) + 'px', top: Math.min(y0, y1) + 'px', width: Math.abs(x1 - x0) + 'px', height: Math.abs(y1 - y0) + 'px' });
  const move = ev => { x1 = Math.min(r.width, Math.max(0, ev.clientX - r.left)); y1 = Math.min(r.height, Math.max(0, ev.clientY - r.top)); put(); };
  const up = () => {
    removeEventListener('mousemove', move); removeEventListener('mouseup', up); box.remove();
    const k = v => Math.round(v * 1000);
    let rb;
    if (Math.abs(x1 - x0) < 8 || Math.abs(y1 - y0) < 8) {        // 그냥 누르면 그 자리에 알맞은 크기로
      const w = 220, h = 110, cx = k(x0 / r.width), cy = k(y0 / r.height);
      const l = Math.max(0, Math.min(1000 - w, cx - w / 2)), t = Math.max(0, Math.min(1000 - h, cy - h / 2));
      rb = [l, t, l + w, t + h];
    } else rb = [k(Math.min(x0, x1) / r.width), k(Math.min(y0, y1) / r.height), k(Math.max(x0, x1) / r.width), k(Math.max(y0, y1) / r.height)];
    dragged = true; setTimeout(() => { dragged = false; }, 0);
    editInline(-1, rb);
  };
  put(); addEventListener('mousemove', move); addEventListener('mouseup', up);
}
function editInline(i, rb){
  const layer = $('.sv-layer', el); if (!layer || !NS.Type) return;
  if (editing && editing.i === i && i >= 0) return;
  finishEdit(true);
  if (!st.overlay) { st.overlay = true; save(); layout(true); drawBoxes(); }
  const T = NS.Type, x = i >= 0 ? segs()[i] : null;
  let o = i >= 0 ? $(`.sv-ov[data-i="${i}"]`, layer) : null;
  const fs = o ? getComputedStyle(o).fontSize : null;
  if (i >= 0 && !o) return;
  if (!o) {
    o = document.createElement('div'); o.className = 'sv-ov clean on';
    Object.assign(o.style, { left: rb[0] / 10 + '%', top: rb[1] / 10 + '%', width: (rb[2] - rb[0]) / 10 + '%', height: (rb[3] - rb[1]) / 10 + '%' });
    layer.append(o);
  }
  const style = x ? T.styleOf(x) : T.cur();
  o.classList.add('editing');
  o.innerHTML = '<div class="sv-ed" contenteditable="plaintext-only" spellcheck="false"></div>';
  const ed = o.firstChild; ed.textContent = x ? (x.t || x.s || '') : '';
  editing = { i, o, ed, rb, auto: !style.z };
  restyleEditing(style, fs);
  ed.focus();
  const sel_ = getSelection(); sel_.selectAllChildren(ed); if (x?.t) sel_.collapseToEnd();
  ed.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' || (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey))) { ev.preventDefault(); ev.stopPropagation(); finishEdit(true); }
  });
  ed.addEventListener('blur', () => setTimeout(() => { if (editing?.ed === ed && !el.contains(document.activeElement?.closest?.('.tp-bar, .tp-pop') || null)) finishEdit(true); }, 0));
}
function restyleEditing(style, fs){
  const E = editing; if (!E) return;
  const layer = $('.sv-layer', el), pw = layer.clientWidth || 800;
  NS.Type.applyCss(E.o, style, pw);
  if (!style.z) E.o.style.fontSize = fs || Math.round(Math.max(14, pw * 0.028)) + 'px';
}
function finishEdit(ok){
  const E = editing; if (!E) return; editing = null;
  const v = E.ed.innerText.replace(/\n+$/, '');
  if (ok && E.i >= 0) {
    const x = segs()[E.i];
    if (x && v !== x.t) api.commit(L('글 고치기', 'Edit text'), tx => tx.set(E.i, { t: v, st: v.trim() ? (v === x.a ? 1 : 2) : 0 }), x.id);
  } else if (ok && v.trim()) {
    const sc = scan(), li = sc.L.push([page, ...E.rb]) - 1, here = index().get(page) || [];
    const at = here.length ? here[here.length - 1] + 1 : segs().findIndex(y => y.ln && sc.L[y.ln[0]] && sc.L[y.ln[0]][0] > page);
    const pos = at < 0 ? segs().length : at;
    const seg = { id: (crypto.randomUUID?.() || String(Date.now() + Math.random())).replace(/-/g, '').slice(0, 8), s: '', t: v, a: '', st: 2, g: 1, h: false, ln: [li, li], bx: E.rb.slice(), fx: NS.Type.cur(), free: 1 };
    api.commit(L('새 글상자', 'New text box'), tx => tx.splice(pos, 0, [seg]));
    sel = pos; listKey = '';
  }
  E.o.remove();
  drawBoxes(); syncList(); typeBar?.render();
}
// 쪽 하나를 내보낼 재료: 원본(번역을 얹고 글자 지우기를 켰으면 지운 그림)과 그 크기에 맞춘 글상자 HTML
async function exportParts(pg){
  const sc = scan(), src = await getSrc(), c = await src.canvas(pg, { max: 4096 });
  let base = c;
  if (st.overlay && st.erase && isManga()) {
    const { boxes, key } = pageBoxes(c, pg), done = erased.get(key);   // 뷰어에서 이미 지운 쪽이면 그대로 쓴다
    if (done) base = done;
    else if (boxes.length) {
      eraseUrls = eraseUrls || await NS.Manga.ensureModels(['ocr', 'erase'], L('글자를 지운 그림으로 내보내려면 지우기 모델이 필요합니다.', 'The erasing model is needed to export erased pages.'));
      if (eraseUrls) { const r = await NS.Manga.erasePage(c, boxes, eraseUrls); base = document.createElement('canvas'); base.width = r.bitmap.width; base.height = r.bitmap.height; base.getContext('2d').drawImage(r.bitmap, 0, 0); r.bitmap.close?.(); }
    }
  }
  let text = null;
  if (st.overlay && isManga()) {
    const W = base.width, Hh = base.height, k = W / ($('.sv-layer', el)?.clientWidth || 800);
    const host = document.createElement('div'); host.className = 'sv-page';
    Object.assign(host.style, { position: 'fixed', left: '-200000px', top: '0', width: W + 'px', height: Hh + 'px', background: 'none', boxShadow: 'none' });
    const lay = document.createElement('div'); lay.className = 'sv-layer'; host.append(lay); el.append(host);
    lay.innerHTML = boxesHTML(pg, -1, true);
    lay.querySelectorAll('.sv-ov').forEach(o => fitOv(o, W, null, k));
    await document.fonts.ready;
    text = NS.Draw.textOps(host); host.remove();
  }
  return { base, text };
}
function exportMenu(btn){
  document.querySelector('#scanView .sv-menu')?.remove();
  const m = document.createElement('div'); m.className = 'sv-menu';
  m.innerHTML = `<button data-x="one">${L('이 쪽을 PNG로 저장…', 'Save this page as PNG…')}</button><button data-x="all">${L('모든 쪽을 폴더에 PNG로 저장…', 'Save all pages to a folder…')}</button>`;
  el.append(m); const r = btn.getBoundingClientRect(); Object.assign(m.style, { left: Math.min(innerWidth - 240, r.left) + 'px', top: r.bottom + 4 + 'px' });
  const close = () => { m.remove(); removeEventListener('mousedown', out, true); };
  const out = ev => { if (!m.contains(ev.target)) close(); };
  addEventListener('mousedown', out, true);
  m.onclick = ev => { const x = ev.target.closest('[data-x]')?.dataset.x; if (!x) return; close(); finishEdit(true); NS.Draw.exportPages(x === 'one' ? [page] : pages(), x === 'all'); };
}
const drawHooks = {
  api: () => api, scan, segs, proj, page: () => page, st: () => st, save,
  visible: () => open && isManga(), erasedShown: () => cleanShown(),
  textBoxes: () => isManga() ? itemsHere().filter(i => segs()[i].t?.trim()).map(i => ({ i, text: segs()[i].t, hv: !!segs()[i].hv, sel: i === sel })) : [],
  selectBox: i => { if (tool !== 'select' && tool !== 'text') setTool('select'); if (!st.overlay) { st.overlay = true; save(); layout(true); draw(); } select(i); },
  healUrls: async () => (eraseUrls = eraseUrls || await NS.Manga.ensureModels(['ocr', 'erase'], L('AI 지우개는 지우기 모델(만화로 학습한 LaMa)을 씁니다.', 'The AI eraser uses the erasing model (LaMa trained on manga).'))),
  redrawText: () => drawBoxes(), tool: () => tool, setTool, prevTool: () => prevTool, exportParts,
  progress: msg => { const r = $('#svEraseRun', el); if (msg) { r.hidden = false; r.textContent = msg; } else { r.hidden = !erasing; if (erasing) r.textContent = L('원래 글자 지우는 중…', 'Erasing the lettering…'); } },
};
// ---------- 글자 설정 막대 (ocr-type.js) ----------
let typeBar = null;
const typeCtx = {
  get(){ if (editing && editing.i < 0) return { style: NS.Type.cur(), n: 0 }; const x = sel >= 0 && st.overlay ? segs()[sel] : null; return x && x.t?.trim() ? { style: NS.Type.styleOf(x), n: 1 } : { style: NS.Type.cur(), n: 0 }; },
  apply(patch, whole){
    const T = NS.Type, { style, n } = typeCtx.get(), next = T.clean(whole ? patch : { ...style, ...patch });
    if (n) { const x = segs()[sel]; api.commit(L('글자 설정', 'Text style'), tx => tx.set(sel, { fx: next }), x.id); }
    T.setCur(next);                    // 마지막으로 쓴 설정을 이어서 쓴다 (껐다 켜도 유지)
    if (editing) restyleEditing(next, editing.o.style.fontSize);
    drawBoxes(); typeBar?.render();
  },
  preview(patch){
    if (sel < 0) return;
    const o = $(`.sv-ov[data-i="${sel}"]`, el); if (!o) return;
    fitOv(o, $('.sv-layer', el).clientWidth, NS.Type.clean({ ...typeCtx.get().style, ...patch }));
  },
};
function grow(ta){ if (!ta.offsetParent) return; ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; }
function drawList(items){
  const list = $('#svList', el), s = segs(), esc = api.esc;
  if (!items.length) { list.innerHTML = `<div class="sv-empty">${L('이 쪽에서는 글자를 찾지 못했습니다.', 'No text was found on this page.')}</div>`; return; }
  list.innerHTML = items.map((i, k) => `
    <div class="sv-item${i === sel ? ' on' : ''}" data-i="${i}">
      <div class="sv-no" data-sv="pick">${k + 1}</div>
      <div class="sv-txt">
        <textarea class="sv-src" rows="1" spellcheck="false" data-f="s" title="${L('읽은 원문 (잘못 읽은 글자는 여기서 고칩니다)', 'Recognized text (fix misread characters here)')}">${esc(s[i].s)}</textarea>
        <textarea class="sv-tr" rows="1" spellcheck="false" data-f="t" placeholder="${L('아직 번역하지 않았습니다', 'Not translated yet')}">${esc(s[i].t)}</textarea>
      </div>
      <div class="sv-tools">
        <button data-sv="re" title="${L('이 글만 다시 번역', 'Translate this again')}">↻</button>
        <button data-sv="del" title="${L('목록에서 빼기 (잘못 잡힌 글자 등)', 'Remove from the list')}">✕</button>
      </div>
    </div>`).join('');
  list.querySelectorAll('textarea').forEach(grow);
  list.scrollTop = 0;
}
// 번역이 들어오거나 교정 화면·되돌리기로 글이 바뀌면 따라 고친다 (고치고 있는 칸은 건드리지 않는다)
function syncList(){
  const items = itemsHere(), s = segs(), list = $('#svList', el);
  const key = page + ':' + items.map(i => s[i].id).join(',');
  if (key !== listKey) { listKey = key; drawList(items); drawBoxes(); showErased(seq); return; }
  let changed = false; const busy = state().busy;
  list.querySelectorAll('.sv-item').forEach(it => {
    const i = +it.dataset.i, x = s[i]; if (!x) return;
    it.classList.toggle('busy', !!busy?.has?.(i));
    it.querySelectorAll('textarea').forEach(ta => {
      const v = x[ta.dataset.f] || '';
      if (ta !== document.activeElement && ta.value !== v) { ta.value = v; grow(ta); changed = true; }
    });
  });
  // 되돌리기 등으로 글자 설정·칸 위치가 바뀌면 다시 그린다
  const fk = sel + '|' + items.map(i => JSON.stringify([s[i].fx || 0, s[i].bx || 0, s[i].hv || 0])).join();
  if (fk !== fxKey) { const first = !fxKey; fxKey = fk; if (!first) { changed = true; typeBar?.render(); } }
  if (changed && st.overlay) drawBoxes();
}
let fxKey = '';
function syncTop(){
  const p = proj(), s = segs(), ps = pages(), here = itemsHere(); let all = 0, mine = 0;
  for (let i = 0; i < s.length; i++) if (s[i].st === 0) all++;
  for (const i of here) if (s[i].st === 0) mine++;
  const run = state().running, info = state().runInfo;
  const key = [p.title, page, ps.length, all, mine, run, run ? info?.done : 0].join('|');
  if (key === topKey) return; topKey = key;
  $('#svTitle', el).textContent = p.title;
  const pi = $('#svPage', el); if (pi !== document.activeElement) pi.value = ps.indexOf(page) + 1; pi.max = ps.length;
  $('#svCount', el).textContent = `/ ${api.fmt(ps.length)}`;
  $('#svTrPage', el).textContent = `${L('이 쪽 API 번역', 'API-translate page')} (${api.fmt(mine)})`;
  $('#svTrAll', el).textContent = `${L('전체 번역', 'Translate all')} (${api.fmt(all)})`;
  $('#svTrPage', el).hidden = $('#svTrAll', el).hidden = $('#svTrCopy', el).hidden = !!run;
  $('#svTrPage', el).disabled = !mine; $('#svTrAll', el).disabled = !all;
  $('#svStop', el).hidden = $('#svRun', el).hidden = !run;
  if (run) $('#svRun', el).textContent = `${L('번역 중', 'Translating')} ${api.fmt(info?.done || 0)} / ${api.fmt(info?.total || 0)}`;
}
// 300ms 마다 앱 상태를 보고 따라간다 (원본 앱의 그리기 함수를 건드리지 않기 위한 방식)
function tick(){
  if (!open) return;
  const p = proj();
  if (!p || p.id !== projId || !scan()) { open = false; el.hidden = true; cur = null; closeSrc(); projId = null; return; }
  syncList(); syncTop();
}

// ---------- 움직임 ----------
function goTo(no){
  const ps = pages(); if (!ps.includes(no) || no === page) { topKey = ''; return syncTop(); }
  finishEdit(true); document.activeElement?.blur?.();
  page = no; sel = -1; typeBar?.render(); draw();
}
function step(d){ const ps = pages(), k = ps.indexOf(page) + d; if (k >= 0 && k < ps.length) goTo(ps[k]); }
function select(i, scroll = true){
  if (i === sel) return;
  sel = i;
  el.querySelectorAll('.sv-item').forEach(it => it.classList.toggle('on', +it.dataset.i === i));
  drawBoxes(); typeBar?.render();
  if (scroll) $(`.sv-item[data-i="${i}"]`, el)?.scrollIntoView({ block: 'nearest' });
  else $('.sv-page .on, .sv-hl', el)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function focusItem(i){
  select(i);
  const it = $(`.sv-item[data-i="${i}"]`, el); if (!it) return;
  (st.show === 'src' ? $('.sv-src', it) : $('.sv-tr', it))?.focus({ preventScroll: true });
}
// 책·문서: 원본에서 누른 자리와 가장 가까운 줄 → 그 줄에 걸친 문장
function pickLine(x, y){
  const sc = scan(); let best = -1, bd = 1e9;
  sc.L.forEach((b, j) => { if (b[0] !== page) return; const dx = Math.max(b[1] - x, 0, x - b[3]), dy = Math.max(b[2] - y, 0, y - b[4]), d = dx * dx + dy * dy; if (d < bd) { bd = d; best = j; } });
  if (best < 0 || bd > 30 * 30) return -1;
  return segs().findIndex(s => s.ln && s.ln[0] <= best && best <= s.ln[1]);
}
function commitField(ta){
  const it = ta.closest('.sv-item'), i = +it.dataset.i, x = segs()[i], f = ta.dataset.f, v = ta.value; if (!x) return;
  if (f === 't') { if (v !== x.t) api.commit(L('번역 수정', 'Edit translation'), tx => tx.set(i, { t: v, st: !v.trim() ? 0 : (v === x.a ? 1 : 2) }), x.id); }
  else if (!v.trim()) { ta.value = x.s; grow(ta); }
  else if (v !== x.s) api.commit(L('원문 수정', 'Edit source'), tx => tx.set(i, { s: v }), x.id);
  topKey = ''; if (st.overlay) drawBoxes();
}
async function relink(){
  const sc = scan(), p = proj(), img = sc.kind === 'img';
  let files = await NS._pickFiles(img); if (!files.length) return;
  if (img) {
    files = files.filter(f => !NS._isPdf(f)).sort((a, b) => NS._natural.compare(a.name, b.name));
    const byName = new Map(files.map(f => [f.name, f]));
    const got = (sc.names || []).map(n => byName.get(n));
    files = got.length && got.every(Boolean) ? got : files;
    if (files.length !== sc.files.length) return api.toast(`${L('그림 파일 수가 다릅니다. 처음에 쓴 파일을 모두 골라 주세요:', 'The number of images differs. Select all the original files:')} ${api.fmt(sc.files.length)}`, 'err', 6000);
    const paths = files.map(f => api.Native?.pathForFile?.(f) || '');
    if (paths.every(Boolean)) { sc.files = paths; sc.names = files.map(f => f.name); api.touch(); }
  } else {
    files = files.filter(NS._isPdf).slice(0, 1); if (!files.length) return;
    const path = api.Native?.pathForFile?.(files[0]); if (path) { sc.path = path; sc.name = files[0].name; api.touch(); }
  }
  NS._held.set(p.id, files); closeSrc(); draw();
}
function onClick(e){
  const b = e.target.closest('[data-sv]'), a = b?.dataset.sv;
  if (!a) {
    if (dragged) { dragged = false; return; }          // 끌어서 옮긴 뒤의 클릭은 무시
    if (e.target.closest('.sv-ov.editing') || tool !== 'select' && e.target.closest('.sv-page')) return;
    const ov = e.target.closest('.sv-ov'); if (ov) return select(+ov.dataset.i);   // 칸 고르기 (두 번 누르면 글 고치기)
    const hit = e.target.closest('.sv-box'); if (hit) return focusItem(+hit.dataset.i);
    if (sel >= 0 && st.overlay && e.target.closest('.sv-page')) { sel = -1; el.querySelectorAll('.sv-item.on').forEach(it => it.classList.remove('on')); drawBoxes(); typeBar?.render(); return; }
    const own = e.target.closest('.sv-item'); if (own) return select(+own.dataset.i, false);
    const wrap = e.target.closest('.sv-page');
    if (wrap && !isManga()) { const r = wrap.getBoundingClientRect(), i = pickLine((e.clientX - r.left) / r.width * 1000, (e.clientY - r.top) / r.height * 1000); if (i >= 0) focusItem(i); }
    return;
  }
  const s = segs(), it = b.closest('.sv-item'), i = it ? +it.dataset.i : -1;
  if (a === 'close') return hide('home');
  if (a === 'editor') return hide('editor');
  if (a === 'prev') return step(-1);
  if (a === 'next') return step(1);
  if (a === 'fit') { st.fit = st.fit === 'page' ? 'width' : st.fit === 'width' ? 'height' : 'page'; st.zoom = 1; save(); return layout(true); }
  if (a === 'in' || a === 'out') return zoomAt(st.zoom * (a === 'in' ? 1.2 : 1 / 1.2));
  if (a === 'overlay') { st.overlay = !st.overlay; save(); layout(true); return draw(); }
  if (a === 'region') { regionMode = !regionMode; return layout(); }
  if (a === 'compare') { compareOverride = !compareOn(); layout(true); return draw(); }
  if (a === 'export') return exportMenu(b);
  if (a === 'erase') { st.erase = !st.erase; if (st.erase && !st.overlay) st.overlay = true; save(); layout(true); return draw(); }
  if (a === 'show') { st.show = b.dataset.v; save(); return layout(true); }
  if (a === 'relink') return relink();
  if (a === 'pick') return select(i);
  if (a === 'stop') return api.stop();
  if (a === 're') { document.activeElement?.blur?.(); return api.retranslate([i]); }
  if (a === 'del') {
    if (state().running) return api.toast(L('번역이 진행 중일 때는 뺄 수 없습니다.', 'Cannot remove while translating.'));
    if (s.length <= 1) return;
    document.activeElement?.blur?.();
    if (api.commit(L('글 빼기', 'Remove text'), tx => tx.splice(i, 1))) { sel = -1; listKey = ''; syncList(); api.toast(L('목록에서 뺐습니다. Ctrl+Z로 되돌릴 수 있습니다.', 'Removed. Press Ctrl+Z to undo.')); }
    return;
  }
  // 번역: API 키가 없으면 원본 앱이 여기서 설정 창을 띄운다
  document.activeElement?.blur?.();
  // 복사해서 번역: 화면 아래 막대에서 [복사] → 채팅 AI → [붙여넣기]. 채운 글은 목록과 말풍선에 바로 나온다
  const manualOpt = { here: () => itemsHere(), onApplied: idxs => { syncList(); syncTop(); if (st.overlay) drawBoxes(); if (idxs.length) select(idxs[0]); } };
  if (a === 'trCopy') return api.manual?.('page', manualOpt);
  const idx = (a === 'trAll' ? s.map((_, k) => k) : itemsHere()).filter(k => s[k].st === 0);
  if (!idx.length) return;
  if (a === 'trAll' && api.chooseTranslate) return api.chooseTranslate(idx, 'all', manualOpt);
  api.translate(idx);
}
// 확대·축소: 마우스가 가리키던 그림 위치가 그대로 마우스 밑에 오도록 스크롤을 맞춘다
function zoomAt(z, cx, cy){
  const stage = $('#svStage', el), wrap = $('.sv-page:not(.orig)', el);
  z = Math.min(8, Math.max(0.4, +z.toFixed(3)));
  if (z === st.zoom) return;
  const sr = stage.getBoundingClientRect();
  if (cx == null) { cx = sr.left + sr.width / 2; cy = sr.top + sr.height / 2; }
  const r0 = wrap?.getBoundingClientRect(), fx = r0 ? (cx - r0.left) / r0.width : 0.5, fy = r0 ? (cy - r0.top) / r0.height : 0.5;
  st.zoom = z; save(); layout(true);
  const r1 = wrap?.getBoundingClientRect(); if (!r1) return;
  stage.scrollLeft += r1.left + fx * r1.width - cx;
  stage.scrollTop += r1.top + fy * r1.height - cy;
  stage.classList.toggle('pan', stage.scrollWidth > stage.clientWidth + 1 || stage.scrollHeight > stage.clientHeight + 1);
}
function onWheel(e){
  if (e.ctrlKey) { e.preventDefault(); return zoomAt(st.zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12), e.clientX, e.clientY); }
  // 쪽이 화면에 다 들어와 있으면 휠로 쪽을 넘긴다
  const stage = e.currentTarget;
  if (stage.scrollHeight > stage.clientHeight + 2 || Math.abs(e.deltaY) < 4) return;
  e.preventDefault();
  if (performance.now() - lastWheel < 260) return; lastWheel = performance.now();
  step(e.deltaY > 0 ? 1 : -1);
}
// 뷰어가 열려 있는 동안의 키. 원본 앱의 단축키(새 번역·검색 등)는 가려진 화면에 작용하므로 막고, 저장·되돌리기만 넘긴다
function onKey(e){
  if (!open || document.querySelector('.scrim, .pop')) return;
  const t = e.target, field = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '') || !!t.isContentEditable, ctrl = e.ctrlKey || e.metaKey, k = e.key;
  if (ctrl && k.toLowerCase() === 's') return;
  if (ctrl && !field && /^[zy]$/i.test(k)) return;
  e.stopPropagation();
  if (e.isComposing || e.keyCode === 229) return;
  // Alt+1~9: 단축키로 저장한 글자 설정, Alt+0: 기본 글자 설정 (글을 고치는 중에도)
  if (e.altKey && !ctrl && /^Digit[0-9]$/.test(e.code) && NS.Type && isManga() && st.overlay) {
    e.preventDefault();
    const n = +e.code.slice(5);
    if (n === 0) typeCtx.apply(NS.Type.def(), true);
    else if (!NS.Type.applyPreset(n - 1, typeCtx)) api.toast(L(`Alt+${n}에 저장한 글자 설정이 없습니다. 글자 막대의 ‘＋ 단축키로 저장’으로 만드세요.`, `No style saved on Alt+${n}. Use “＋ Save as shortcut” in the text bar.`));
    return;
  }
  if (k === 'Escape' && !field && sel >= 0 && st.overlay) { e.preventDefault(); sel = -1; el.querySelectorAll('.sv-item.on').forEach(it => it.classList.remove('on')); drawBoxes(); typeBar?.render(); return; }
  if (field) {
    if (k === 'Escape') { e.preventDefault(); t.blur(); }
    else if (k === 'PageDown' || k === 'PageUp') { e.preventDefault(); step(k === 'PageDown' ? 1 : -1); }
    else if (k === 'Enter' && t.id === 'svPage') { e.preventDefault(); t.blur(); }
    else if (k === 'Enter' && ctrl) { e.preventDefault(); const it = itemsHere(), n = it[it.indexOf(sel) + 1]; if (n != null) focusItem(n); else t.blur(); }
    return;
  }
  if (ctrl || e.altKey) return;
  // 도구 단축키 (만화)
  if (isManga() && NS.Draw) {
    const tk = { v: 'select', t: 'text', b: 'pen', e: 'erase', i: 'pick', j: 'heal' }[k.toLowerCase()];
    if (tk) { e.preventDefault(); return setTool(tk); }
    if ((k === '[' || k === ']') && (tool === 'pen' || tool === 'erase' || tool === 'heal')) { e.preventDefault(); return NS.Draw.bumpSize(k === ']' ? 1 : -1); }
    if ((k === 'Delete' || k === 'Backspace') && sel >= 0 && st.overlay) {
      e.preventDefault();
      if (state().running) return api.toast(L('번역이 진행 중일 때는 뺄 수 없습니다.', 'Cannot remove while translating.'));
      const i = sel; if (segs().length <= 1) return;
      if (api.commit(L('글상자 지우기', 'Delete text box'), tx => tx.splice(i, 1))) { sel = -1; listKey = ''; syncList(); api.toast(L('글상자를 지웠습니다. Ctrl+Z로 되돌릴 수 있습니다.', 'Text box deleted. Ctrl+Z to undo.')); }
      return;
    }
    if (k === 'Escape' && tool !== 'select') { e.preventDefault(); return setTool('select'); }
  }
  if (k === 'Escape' && regionMode) { e.preventDefault(); regionMode = false; return layout(); }
  const rtl = !!scan()?.rtl;
  const d = k === 'PageDown' || k === ' ' ? 1 : k === 'PageUp' ? -1 : k === 'ArrowRight' ? (rtl ? -1 : 1) : k === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
  if (d) { e.preventDefault(); return step(d); }
  if (k === 'Home' || k === 'End') { e.preventDefault(); const ps = pages(); return goTo(k === 'Home' ? ps[0] : ps[ps.length - 1]); }
  if (k === '+' || k === '=' || k === '-') { e.preventDefault(); zoomAt(st.zoom * (k === '-' ? 1 / 1.2 : 1.2)); }
}

NS.Viewer = { init(){ api = NS._api(); }, show, hide, isOpen: () => open, refreshType: () => { if (open) { drawBoxes(); typeBar?.render(); } }, _state: () => ({ page, sel, pages: pages() }) };
// 설정 창에서 ‘원본 나란히 보기’를 바꾸면 열려 있는 뷰어에 바로 반영
NS.refreshViewer = () => { compareOverride = null; if (open) { layout(true); draw(); } };
})();
