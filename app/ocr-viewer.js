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
const st = Object.assign({ side: 420, fit: 'page', zoom: 1, show: 'both', overlay: false, erase: true, fill: false }, (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })());
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };
const VIEW_SIDE = 2400;        // 쪽 그림을 그리는 긴 변 (확대해도 선명하도록 넉넉하게)

let el = null, open = false, projId = null, page = 0, sel = -1;
let srcP = null, srcFor = null, seq = 0, listKey = '', topKey = '', lastWheel = 0, cur = null;
const cache = new Map();       // 쪽 번호 → 그려 둔 그림 (앞뒤 쪽을 빨리 넘기려고 몇 장만 둔다)
const erased = new Map();      // '쪽:상자들' → 원래 글자를 지운 그림
let eraseUrls = null, detUrls = null, erasing = 0;

const css = `
#scanView{position:fixed;inset:0;z-index:40;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);font-size:14px}
#scanView[hidden],#scanView [hidden]{display:none!important}
#scanView .sv-top{display:flex;align-items:center;gap:6px;height:54px;padding:0 12px;border-bottom:1px solid var(--line);background:var(--panel);flex:none;white-space:nowrap}
#scanView .sv-top .btn{height:32px;padding:0 10px;font-size:13px;flex:none}
#scanView .sv-top .btn.on{background:var(--hover);color:var(--accent)}
#scanView .sv-cb{background:none;border:0;padding:2px 4px;border-radius:6px;font:inherit;color:inherit;cursor:pointer;white-space:nowrap}#scanView .sv-cb:hover{background:var(--accent-soft);color:var(--accent);text-decoration:underline}
#scanView .sv-title{white-space:nowrap;font-weight:600;font-size:14.5px;overflow:hidden;text-overflow:ellipsis;min-width:60px;margin:0 6px}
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
#scanView .sv-ov{position:absolute;display:flex;align-items:center;justify-content:center;text-align:center;overflow:visible;background:#fff;color:#111;border-radius:14px;padding:.15em;line-height:1.25;word-break:keep-all;overflow-wrap:anywhere;cursor:pointer;font-family:var(--sans,system-ui)}
#scanView .sv-ov.clean{background:transparent;border-radius:0}
#scanView .sv-ov.src{opacity:.55}
#scanView .sv-ov.on{cursor:move;outline:1.5px dashed rgba(232,146,0,.95);outline-offset:1px}
#scanView .sv-rh{position:absolute;width:11px;height:11px;margin:-6px 0 0 -6px;border-radius:2px;background:#fff;border:1.5px solid rgba(232,146,0,.95);z-index:6;box-shadow:0 0 0 1px rgba(255,255,255,.6)}
#scanView .sv-rh.h-nw{left:0;top:0;cursor:nwse-resize}#scanView .sv-rh.h-n{left:50%;top:0;cursor:ns-resize}#scanView .sv-rh.h-ne{left:100%;top:0;cursor:nesw-resize}
#scanView .sv-rh.h-e{left:100%;top:50%;cursor:ew-resize}#scanView .sv-rh.h-se{left:100%;top:100%;cursor:nwse-resize}#scanView .sv-rh.h-s{left:50%;top:100%;cursor:ns-resize}
#scanView .sv-rh.h-sw{left:0;top:100%;cursor:nesw-resize}#scanView .sv-rh.h-w{left:0;top:50%;cursor:ew-resize}
#scanView .sv-rh::after{content:'';position:absolute;inset:-6px}
#scanView .sv-rh.sv-side{width:auto;height:auto;margin:0;border:0;background:none;box-shadow:none;border-radius:0;z-index:5}
#scanView .sv-rh.sv-side::after{display:none}
#scanView .sv-side.s-n{left:8px;right:8px;top:-5px;height:10px;cursor:ns-resize}#scanView .sv-side.s-s{left:8px;right:8px;bottom:-5px;height:10px;cursor:ns-resize}
#scanView .sv-side.s-w{top:8px;bottom:8px;left:-5px;width:10px;cursor:ew-resize}#scanView .sv-side.s-e{top:8px;bottom:8px;right:-5px;width:10px;cursor:ew-resize}
#scanView .sv-rh.h-n,#scanView .sv-rh.h-s,#scanView .sv-rh.h-e,#scanView .sv-rh.h-w{border-radius:50%}
#scanView .sv-tip{position:fixed;z-index:1000;padding:3px 8px;border-radius:6px;background:rgba(20,20,20,.85);color:#fff;font-size:11.5px;pointer-events:none;white-space:nowrap}
#scanView .sv-ed span{white-space:pre-wrap}
#scanView .sv-stage.pan{cursor:grab}
#scanView .sv-stage.panning,#scanView .sv-stage.panning *{cursor:grabbing!important}
#scanView .sv-erase{font-size:12.5px;color:var(--ink3)}
#scanView .sv-fn{margin-left:5px;font-size:11px;padding:0 6px;border-radius:9px;background:var(--line,#ddd);color:var(--ink2)}
#scanView .sv-fn:empty{display:none}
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
#scanView .sv-mini{position:fixed;z-index:900;display:flex;align-items:center;gap:3px;padding:4px 5px;border-radius:10px;background:var(--panel);border:1px solid var(--line);box-shadow:0 6px 22px rgba(0,0,0,.28);font-size:12.5px;white-space:nowrap}
#scanView .sv-mini.hide{display:none}
#scanView .sv-mini button{height:26px;min-width:26px;padding:0 7px;border-radius:6px;color:var(--ink);background:transparent}
#scanView .sv-mini button:hover{background:var(--hover)}#scanView .sv-mini button.on{background:var(--accent);color:#fff}
#scanView .sv-mini .mi-font{max-width:150px;overflow:hidden;text-overflow:ellipsis;border:1px solid var(--line);background:var(--card)}
#scanView .sv-mini .mi-z{display:inline-flex;align-items:center;border:1px solid var(--line);border-radius:6px;background:var(--card)}
#scanView .sv-mini .mi-z input{width:44px;height:24px;border:0;background:transparent;color:var(--ink);text-align:right;font-size:12.5px;-moz-appearance:textfield}
#scanView .sv-mini .mi-z input::-webkit-inner-spin-button{display:none}
#scanView .sv-mini .mi-z button{min-width:18px;padding:0 3px;height:24px}
#scanView .sv-mini .mi-c input{width:26px;height:24px;padding:0;border:1px solid var(--line);border-radius:6px;background:none;cursor:pointer}
#scanView .sv-mini .mi-ok{background:var(--accent);color:#fff;font-weight:700;min-width:30px}
#scanView .sv-mini .mi-ok:hover{background:var(--accent);filter:brightness(1.1)}
#scanView .sv-mini .mi-x{font-weight:700}
#scanView .sv-mini .mi-sep{width:1px;height:18px;background:var(--line);margin:0 2px}
#scanView .sv-edge{position:absolute;z-index:6;cursor:move}
#scanView .sv-edge.e-t{left:-14px;right:-14px;top:-16px;height:11px}#scanView .sv-edge.e-b{left:-14px;right:-14px;bottom:-16px;height:11px}
#scanView .sv-edge.e-l{top:-5px;bottom:-5px;left:-16px;width:11px}#scanView .sv-edge.e-r{top:-5px;bottom:-5px;right:-16px;width:11px}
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
      <button class="btn ghost" data-sv="undo" id="svUndo" title="${L('되돌리기 (Ctrl+Z)', 'Undo (Ctrl+Z)')}">↶</button>
      <button class="btn ghost" data-sv="redo" id="svRedo" title="${L('다시 실행 (Ctrl+Y · Ctrl+Shift+Z)', 'Redo (Ctrl+Y)')}">↷</button>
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
            <button class="btn ghost" data-sv="ocrPg" id="svOcrPg"></button>
            <button class="btn ghost" data-sv="finPg" id="svFinPg"></button>
            <button class="btn ghost" data-sv="trashPg" id="svTrashPg" title="${L('이 쪽 그림을 화에서 빼서 서재 휴지통으로 옮깁니다 (말풍선·번역도 함께 보관, 되살리면 원래 자리로)', 'Move this page to the library trash (restorable)')}">🗑 ${L('이 쪽 빼기', 'Remove page')}</button>
            <button class="btn ghost" data-sv="region" id="svRegion" title="${L('쪽 그림에서 마우스로 끌어 고른 곳의 글자를 읽어 텍스트로 보여 줍니다. 복사하거나 검색해 보세요. Esc로 끝', 'Drag over the page to read the text there, then copy or search it. Esc to stop')}">⬚ ${L('영역 글자 읽기', 'Read area text')}</button>
            <button class="btn ghost" data-sv="overlay" id="svOverlay" title="${L('번역문을 말풍선 자리에 얹어서 보기', 'Show translations over the speech bubbles')}">${L('말풍선에 번역 얹기', 'Translation in bubbles')}</button>
            <button class="btn ghost" data-sv="erase" id="svErase" title="${L('찾아낸 대사(말풍선 글자)를 지우기 모델로 자동으로 지우고 그 자리에 번역을 얹습니다. 끄면 흰 상자로 가립니다. 그림 위 배경 글자는 왼쪽 도구의 AI 지우개(J)로 직접 칠해 지우세요.', 'Automatically erase detected dialogue and place the translation there (off: cover with white boxes). Remove background lettering yourself with the AI eraser (J).')}">${L('대사 자동 지우기', 'Auto-erase dialogue')}</button>
            <button class="btn ghost" data-sv="fill" id="svFill" title="${L('켜면 그림 위에 쓰인 대사 자리를 지우기 모델(LaMa)로 배경까지 되살려 메웁니다. 더 깔끔하지만 쪽마다 몇 초 걸립니다. 끄면 글자만 빠르게 지웁니다(둘레 색으로). 한 곳만 고치려면 AI 지우개(J)로 칠하세요.', 'When on, dialogue over artwork is restored with the erasing model (LaMa) — cleaner but takes a few seconds per page. Off: only the lettering is removed quickly. To fix one spot, paint it with the AI eraser (J).')}">✨ ${L('AI 배경 채우기', 'AI background fill')}<span class="sv-fn" id="svFillN"></span></button>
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
        <div id="svFx"></div>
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
  $('#svStage', el).addEventListener('contextmenu', onStageMenu);
  $('#svStage', el).addEventListener('dblclick', e => { const o = !e.target.closest('.sv-rot, .sv-mesh') && !NS.Fx?.mode() && e.target.closest('.sv-ov'); if (o && !o.classList.contains('editing') && (tool === 'select' || tool === 'text')) { select(+o.dataset.i, true); editInline(+o.dataset.i); } });
  typeBar = NS.Type?.bar($('#svType', el), typeCtx);
  if (typeBar) { const r0 = typeBar.render; typeBar.render = (...a) => { const v = r0.apply(typeBar, a); syncMini(); NS.Fx?.renderPanel(); return v; }; }
  NS.Fx?.attach(fxHooks, $('#svFx', el));
  $('#svStage', el).addEventListener('scroll', () => { $('.sv-mini', el)?.classList.add('hide'); clearTimeout(miniT); miniT = setTimeout(syncMini, 180); }, { passive: true });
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
  for (const [k, old] of cache) { if (cache.size <= 6) break; if (old === cur || old === c || old.isConnected) continue; old.width = old.height = 0; cache.delete(k); }
  return c;
}

// ---------- 그리기 ----------
function syncOcrBtn(){
  if (!el) return;
  const b = $('#svOcrPg', el); if (!b) return;
  const sc = scan(), d = sc?.done, undone = !!d && d[page - 1] === false;   // 그림만 넣은 쪽: 여기서 글자 인식
    b.hidden = !(isManga() && sc?.kind === 'img' && NS._ocrPages);
  { const t = $('#svTrashPg', el); if (t) t.hidden = !(isManga() && sc?.kind === 'img' && NS.Lib?.trashPages && (sc.files?.length || 0) > 1); } b.className = 'btn ' + (undone ? 'primary' : 'ghost');
  { const f = $('#svFinPg', el); if (f) { const on = !!sc?.fin?.[page - 1]; f.hidden = !(isManga() && sc?.kind === 'img' && NS.Lib?.setFinPages); f.className = 'btn ' + (on ? 'primary' : 'ghost');
      f.textContent = on ? L('✔ 끝낸 쪽', '✔ Finished') : L('☐ 끝냄 표시', '☐ Mark finished');
      f.title = on ? L('이 쪽은 다 된 쪽으로 세고 있습니다. 누르면 표시를 풉니다.', 'Counted as finished. Click to unmark.') : L('다른 곳에서 이미 다 만든 쪽 등 — 누르면 번역 진행과 상관없이 다 된 쪽으로 셉니다', 'Count this page as finished regardless of translation progress'); } }
    b.textContent = undone ? L('🔍 이 쪽 글자 인식', '🔍 Recognize this page') : L('🔍 다시 인식', '🔍 Re-recognize');
    b.title = undone ? L('이 쪽은 아직 글자를 읽지 않았습니다. 누르면 이 쪽의 말풍선을 읽습니다.', 'This page has not been read yet.') : L('이 쪽의 말풍선을 다시 읽습니다 (번역이 있으면 묻습니다)', 'Read this page again');
}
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
  $('#svRegion', el).classList.toggle('on', regionMode);
  syncOcrBtn(); el.classList.toggle('region', regionMode);
  $('#svErase', el).hidden = !isManga(); $('#svErase', el).classList.toggle('on', !!(st.erase && st.overlay));
  $('#svFill', el).hidden = !(isManga() && st.erase && st.overlay); $('#svFill', el).classList.toggle('on', !!st.fill);
  $('#svType', el).hidden = !(isManga() && st.overlay && NS.Type);
  $('#svPenWrap', el).hidden = !(tool === 'pen' || tool === 'erase' || tool === 'pick' || tool === 'heal');
  $('#svTools', el).hidden = !isManga() || !NS.Draw; $('#svExport', el).hidden = !isManga() || !NS.Draw;
  el.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === tool));
  for (const t of ['select', 'text', 'pen', 'erase', 'pick', 'heal']) el.classList.toggle('tool-' + t, tool === t && isManga());
  NS.Draw?.renderBar(); NS.Draw?.renderPanel(); NS.Fx?.renderPanel();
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
  listKey = topKey = ''; syncTop(); syncList(); syncOcrBtn();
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
  const ps = pages(), at = ps.indexOf(page), nx = ps[at + 1], pv = ps[at - 1];
  setTimeout(async () => { if (!open || my !== seq) return; await prefetch(nx, my); await prefetch(pv, my, !st.fill); }, 120);
}
// ---------- 원래 글자 지우기 ----------
// 이 쪽 말풍선들의 상자 (그림 픽셀 좌표)와, 상자가 바뀌면(글 빼기 등) 다시 지우도록 쓰는 열쇠
// 직접 만든 글상자(free)는 원래 글자가 아니므로 지우지 않는다 (그 밑의 그림이 지워지면 안 된다)
function pageBoxes(c, pg = page){
  const sc = scan(), s = segs(), boxes = [];
  for (const i of index().get(pg) || []) { const ln = s[i].ln; if (!ln || s[i].free) continue; for (let j = ln[0]; j <= ln[1]; j++) { const b = sc.L[j]; if (b && b[0] === pg) boxes.push([b[1] / 1000 * c.width, b[2] / 1000 * c.height, b[3] / 1000 * c.width, b[4] / 1000 * c.height]); } }
  return { boxes, key: (st.fill ? 'ai|' : 'v2|') + (sc.tok?.[pg - 1] ?? pg) + ':' + c.width + 'x' + c.height + ':' + boxes.map(b => b.map(Math.round).join(',')).join(';') };
}
// 지운 그림 디스크 보관: 작품·쪽·글자 칸이 같으면 다시 지우지 않고 바로 읽는다
async function diskName(key){
  const b = new TextEncoder().encode('v1|' + (proj()?.id || '') + '|' + key);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', b))].map(x => x.toString(16).padStart(2, '0')).join('');
}
// 지운 그림마다 '그림 위 글자 수' 등을 기억 (디스크에서 읽은 그림에도 AI 채우기 버튼의 숫자를 띄우려고)
const INFO_KEY = 'duet-erase-info';
const infoGet = name => { try { return JSON.parse(localStorage.getItem(INFO_KEY) || '{}')[name] || null; } catch { return null; } };
function infoPut(name, info){
  try { const m = JSON.parse(localStorage.getItem(INFO_KEY) || '{}'); delete m[name]; m[name] = info; const ks = Object.keys(m); for (const k of ks.slice(0, Math.max(0, ks.length - 600))) delete m[k]; localStorage.setItem(INFO_KEY, JSON.stringify(m)); } catch {}
}
async function erasedFromDisk(key){
  const N = api.Native; if (!N?.eraseCacheGet) return null;
  try {
    const buf = await N.eraseCacheGet(await diskName(key)); if (!buf) return null;
    const bmp = await createImageBitmap(new Blob([buf], { type: 'image/png' }));
    const out = document.createElement('canvas'); out.width = bmp.width; out.height = bmp.height; out.getContext('2d').drawImage(bmp, 0, 0); bmp.close();
    out.className = 'erased'; const name = await diskName(key), info = infoGet(name); if (info) out.dataset.info = JSON.stringify(info);
    return out;
  } catch { return null; }
}
function erasedToDisk(key, canvas){
  const N = api.Native; if (!N?.eraseCachePut) return;
  canvas.toBlob(async b => { try { if (b) { const name = await diskName(key); await N.eraseCachePut(name, new Uint8Array(await b.arrayBuffer())); if (canvas.dataset.info) infoPut(name, JSON.parse(canvas.dataset.info)); } } catch {} }, 'image/png');
}
function keepErased(key, out){
  erased.set(key, out);
  for (const [k, old] of erased) { if (erased.size <= 6) break; if (old === out || old.isConnected) continue; old.width = old.height = 0; erased.delete(k); }   // 화면에 떠 있는 것은 버리지 않는다
}
// 앞뒤 쪽을 미리: 그림을 풀어 두고, 글자를 지운 그림도 디스크에서 읽어 둔다 (쪽 넘김이 바로 되게)
async function prefetch(no, my, bg = true){
  if (no == null) return;
  try {
    const c = await pageCanvas(no); if (!open || my !== seq) return;
    if (st.overlay && st.erase && isManga()) {
      const { boxes, key } = pageBoxes(c, no); if (!boxes.length || erased.has(key)) return;
      const ec = await erasedFromDisk(key); if (ec) { if (!erased.has(key)) keepErased(key, ec); return; }
      const urls = st.fill ? eraseUrls : (detUrls || eraseUrls);   // 모델 받기 창은 띄우지 않는다 (이미 받은 때만)
      if (bg && urls && open && my === seq) eraseJob(c, boxes, key, urls, 0).catch(() => {});   // 뒤에서 미리 지워 둔다 (손으로 하는 일보다 뒤에)
    }
  } catch {}
}
const cleanShown = () => !!$('.sv-page canvas.erased', el);
const eraseJobs = new Map();   // 지우는 중인 쪽 (같은 쪽을 두 번 지우지 않도록)
// 지울 모델 주소: 글자만 지우기는 검출기만, AI 채우기는 지우기 모델(LaMa)까지
async function urlsFor(ai){
  if (ai) return eraseUrls = eraseUrls || await NS.Manga.ensureModels(['ocr', 'erase'], L('그림 위 대사 자리의 배경을 되살려 메우려면 지우기 모델(만화로 학습한 LaMa)이 필요합니다.', 'Restoring the background under dialogue needs the erasing model (LaMa trained on manga).'));
  return detUrls = detUrls || eraseUrls || await NS.Manga.ensureModels(['ocr'], L('말풍선의 원래 글자를 지우려면 말풍선 찾기 모델이 필요합니다.', 'Erasing the original lettering needs the bubble detection model.'));
}
function eraseJob(c, boxes, key, urls, pri){
  let job = eraseJobs.get(key); if (job) return job;
  const run = $('#svEraseRun', el), show = pri > 0;
  if (show) { erasing++; run.hidden = false; run.textContent = st.fill ? L('배경까지 메우는 중…', 'Filling the background…') : L('원래 글자 지우는 중…', 'Erasing the lettering…'); }
  job = NS.Manga.erasePage(c, boxes, urls, { ai: key.startsWith('ai|'), pri, mk: (proj()?.id || '') + '|' + key.split(':').slice(0, 2).join(':').replace(/^(ai|v2)\|/, '') }).then(r => {
    const out = document.createElement('canvas'); out.width = r.bitmap.width; out.height = r.bitmap.height;
    out.getContext('2d').drawImage(r.bitmap, 0, 0); r.bitmap.close?.();
    out.className = 'erased'; out.dataset.info = JSON.stringify({ flat: r.flat, ai: r.ai, rough: r.rough, ms: r.ms, ep: r.ep });
    keepErased(key, out); erasedToDisk(key, out);
    return out;
  }).finally(() => { eraseJobs.delete(key); if (show && !--erasing) run.hidden = true; });
  eraseJobs.set(key, job);
  return job;
}
// 그림 위 글자 수 (AI 채우기로 더 깔끔해질 곳) 를 버튼에 띄운다
function syncFillN(ec){
  const n = $('#svFillN', el); if (!n) return;
  let r = 0; try { r = JSON.parse(ec?.dataset.info || '{}').rough || 0; } catch {}
  n.textContent = !st.fill && r ? String(r) : '';
}
async function showErased(my){
  if (!(st.overlay && st.erase && isManga()) || !cur) return;
  const c = cur, { boxes, key } = pageBoxes(c); if (!boxes.length) return syncFillN(null);
  let ec = erased.get(key);
  if (!ec) { ec = await erasedFromDisk(key); if (ec) keepErased(key, ec); }
  if (!ec) {
    const ai = !!st.fill, urls = await urlsFor(ai);
    if (!urls) { if (ai) { st.fill = false; save(); layout(true); return showErased(my); } st.erase = false; save(); layout(true); drawBoxes(); return; }
    if (my !== seq) return;
    try { ec = await eraseJob(c, boxes, key, urls, 1); }
    catch (e) { if (my === seq && !/stopped/.test(e.message)) api.toast(L('글자를 지우지 못했습니다: ', 'Could not erase: ') + api.esc(e.message), 'err', 6000); return; }
  }
  if (my !== seq || cur !== c || !(st.overlay && st.erase)) return;
  const wrap = $('.sv-page:not(.orig)', el); const old = wrap?.querySelector('canvas:not(.dl)'); if (!old) return;
  if (old !== ec) wrap.replaceChild(ec, old);
  syncFillN(ec);
  NS.Draw?.syncCanvases(); NS.Draw?.renderPanel();
  drawBoxes();
}
// ---------- 영역 번역: 끌어 고른 곳을 읽어 목록에 넣고 바로 번역 ----------
// 쪽 그림 위에서 누르기: 영역 고르기 / 고른 칸 옮기기·크기 바꾸기 / 확대한 그림 끌어서 보기
let dragged = false;
function onStageDown(e){
  // 글을 고치는 중: 글 위는 커서 옮기기·글자 고르기, 테두리·손잡이(또는 Ctrl+끌기)는 칸 옮기기·크기 바꾸기 (편집과 고른 글자는 그대로)
  const eo = e.target.closest('.sv-ov.editing');
  if (eo) {
    if (e.button !== 0) return;
    const hh = e.target.closest('.sv-rh');
    if (hh) return onBoxDrag(e, eo, hh.dataset.h || 'se');
    if (e.ctrlKey || e.metaKey || e.target.closest('.sv-edge') || e.target === eo) return onBoxDrag(e, eo, null);
    return;
  }
  const rot = e.target.closest('.sv-rot');
  if (rot && NS.Fx) { const o = rot.closest('.sv-ov'); if (e.detail === 2) { e.preventDefault(); const i = +o.dataset.i, x = segs()[i]; if (x?.ef?.rot) { api.commit(L('글상자 회전', 'Rotate text box'), tx => tx.set(i, { ef: NS.Fx.tidy({ ...x.ef, rot: 0 }) }), x.id); drawBoxes(); } return; } return NS.Fx.rotateDrag(e, +o.dataset.i); }
  if (NS.Fx?.mode() && e.button === 0 && sel >= 0 && isManga() && st.overlay && NS.Fx.down(e)) return;
  if (regionMode && e.button === 0) return onRegionDown(e);
  const stage = $('#svStage', el);
  const pw = e.button === 0 && !compareOrig(e) ? e.target.closest('.sv-page') : null;
  if (pw && isManga() && NS.Draw) {
    if (tool === 'pen' && e.altKey) return NS.Draw.down(e, pw, 'pick');
    if (tool === 'pen' || tool === 'erase' || tool === 'pick' || tool === 'heal') return NS.Draw.down(e, pw, tool);
    if (tool === 'text') {
      const o = e.target.closest('.sv-ov');
      if (o && (e.ctrlKey || e.metaKey || e.target.closest('.sv-rh'))) { select(+o.dataset.i, true); return onBoxDrag(e, o, e.target.closest('.sv-rh')?.dataset.h || null); }
      if (o) { e.preventDefault(); select(+o.dataset.i, true); return editInline(+o.dataset.i); }
      return onTextDown(e, pw);
    }
  }
  const ov = e.target.closest('.sv-ov.on') || (e.ctrlKey || e.metaKey ? e.target.closest('.sv-ov') : null), rh = e.target.closest('.sv-rh');
  if (e.button === 0 && ov && !compareOrig(e) && tool === 'select') return onBoxDrag(e, ov, rh ? rh.dataset.h || 'se' : null);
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
// ---------- 떠 있는 글자 막대 (포토샵의 상황별 막대처럼): 고른 글자 바로 위, 또는 고른 글상자 위 ----------
let miniT = 0;
function syncMini(){
  let m = $('.sv-mini', el);
  const T = NS.Type; if (!T || !isManga()) { m?.remove(); return; }
  let rect = null;
  if (editing && editing.sa !== editing.sb) {
    const s_ = getSelection(), rg = s_.rangeCount && s_.getRangeAt(0);
    if (rg && editing.ed.contains(rg.startContainer)) { const rr = [...rg.getClientRects()].filter(q => q.width || q.height); if (rr.length) rect = rr.reduce((a, q) => ({ left: Math.min(a.left, q.left), top: Math.min(a.top, q.top), right: Math.max(a.right, q.right), bottom: Math.max(a.bottom, q.bottom) })); }
    if (!rect) rect = editing.mr || null;
    if (rect) editing.mr = rect;
  } else if (editing) {
    rect = editing.o.getBoundingClientRect();              // 고르지 않고 고치는 중: 칸 위에 (✓ 확정·✕ 취소)
  } else if (sel >= 0 && st.overlay && (tool === 'select' || tool === 'text')) {
    const o = $(`.sv-ov[data-i="${sel}"]`, el); if (o) rect = o.getBoundingClientRect();
  }
  const stage = $('#svStage', el)?.getBoundingClientRect();
  if (!rect || !stage || rect.bottom < stage.top || rect.top > stage.bottom) { m?.remove(); return; }
  const s0 = typeCtx.get().style, part = editing && editing.sa !== editing.sb;
  if (!m) {
    m = document.createElement('div'); m.className = 'sv-mini'; el.append(m);
    m.addEventListener('mousedown', e => { e.stopPropagation(); if (!e.target.closest('input')) e.preventDefault(); });   // 글 고치는 칸의 초점을 뺏지 않는다
    m.addEventListener('click', e => {
      const b = e.target.closest('[data-m]'); if (!b) return; const k = b.dataset.m, s = typeCtx.get().style;
      if (k === 'font') T.pickFont(b, s.f, f => typeCtx.apply({ f }));
      else if (k === 'zl') T.sizeList(b, s.z, z => typeCtx.apply({ z }));
      else if (k === 'zup' || k === 'zdn') T.bumpZ(typeCtx, (k === 'zup' ? 2 : -2) * (e.altKey ? 5 : 1));
      else if (k === 'b') typeCtx.apply({ b: s.b ? 0 : 1 });
      else if (k === 'cpy') typeCtx.copy();
      else if (k === 'pst') typeCtx.paste();
      else if (k === 'edit' && sel >= 0) editInline(sel);
      else if (k === 'ok') commitSel();
      else if (k === 'cancel') { finishEdit(false); commitSel(); }
    });
    m.addEventListener('change', e => {
      const k = e.target.dataset.m;
      if (k === 'z') typeCtx.apply({ z: Math.max(0, Math.min(400, +e.target.value || 0)) });
      if (k === 'c') typeCtx.apply({ c: e.target.value });
    });
    m.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.m === 'z') { e.preventDefault(); e.target.dispatchEvent(new Event('change', { bubbles: true })); editing?.ed.focus(); } });
    m.addEventListener('wheel', e => {
      const inp = e.target.closest('input[data-m=z]'); if (!inp) return; e.preventDefault();
      inp.value = Math.max(1, Math.min(400, (+inp.value || Math.round(typeCtx.size() || 20)) + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 10 : 1)));
      clearTimeout(inp._t); inp._t = setTimeout(() => typeCtx.apply({ z: +inp.value }), 300);
    }, { passive: false });
  }
  const esc = api.esc, zv = s0.z || '', fam = T.family(s0.f);
  const key = JSON.stringify([s0.f, s0.z, s0.c, s0.b, part, !!editing]);
  if (m.dataset.k !== key && !m.contains(document.activeElement)) {
    m.dataset.k = key;
    m.innerHTML = `<button data-m="font" class="mi-font" style="font-family:${esc(fam)}" title="${esc(L('글꼴', 'Font'))}">${esc(s0.f || L('기본 글꼴', 'Default font'))} ▾</button>
      <span class="mi-z"><input type="number" data-m="z" min="0" max="400" value="${zv}" placeholder="${esc(L('자동', 'auto'))}" title="${esc(L('글자 크기 (휠로 조절)', 'Size (wheel to change)'))}"><button data-m="zl" title="${esc(L('크기 목록', 'Size list'))}">▾</button></span>
      <button data-m="zdn" title="${esc(L('작게 (Ctrl+Shift+<)', 'Smaller (Ctrl+Shift+<)'))}">가−</button><button data-m="zup" title="${esc(L('크게 (Ctrl+Shift+>)', 'Bigger (Ctrl+Shift+>)'))}">가+</button>
      <label class="mi-c" title="${esc(L('글자색', 'Text color'))}"><input type="color" data-m="c" value="${s0.c}"></label>
      <button data-m="b" class="${s0.b ? 'on' : ''}" title="${esc(L('굵게 (Ctrl+B)', 'Bold (Ctrl+B)'))}"><b>B</b></button>
      <i class="mi-sep"></i>
      ${editing ? '' : `<button data-m="edit" title="${esc(L('글 고치기 (두 번 클릭)', 'Edit text (double-click)'))}">✎</button>`}
      <button data-m="cpy" title="${esc(L('복사 (Ctrl+C)', 'Copy (Ctrl+C)'))}">${esc(L('복사', 'Copy'))}</button><button data-m="pst" title="${esc(L('붙여넣기 (Ctrl+V)', 'Paste (Ctrl+V)'))}">${esc(L('붙여넣기', 'Paste'))}</button>
      <i class="mi-sep"></i>
      ${editing ? `<button data-m="cancel" class="mi-x" title="${esc(L('고친 글 취소', 'Cancel text changes'))}">✕</button>` : ''}<button data-m="ok" class="mi-ok" title="${esc(L('확정: 지금 상태로 두고 고르기를 풉니다 (Esc)', 'Commit and deselect (Esc)'))}">✓</button>`;
  }
  m.classList.remove('hide');
  const mw = m.offsetWidth, mh = m.offsetHeight;
  const gap = editing ? 24 : 50;                           // 칸 바깥의 손잡이·옮기기 띠·회전 손잡이를 가리지 않게                           // 칸 바깥의 손잡이·옮기기 띠를 가리지 않게
  let x = (rect.left + rect.right) / 2 - mw / 2, y = (editing ? editing.o.getBoundingClientRect().top : rect.top) - mh - gap;
  if (y < stage.top + 4) y = (editing ? editing.o.getBoundingClientRect().bottom : rect.bottom) + gap;
  x = Math.max(stage.left + 4, Math.min(x, stage.right - mw - 4));
  m.style.left = x + 'px'; m.style.top = Math.min(y, stage.bottom - mh - 4) + 'px';
}
// 확정 (클립스튜디오의 ✓): 고치던 글을 저장하고 고르기를 풀어 아무것도 고르지 않은 상태로
function commitSel(){
  finishEdit(true);
  sel = -1; el.querySelectorAll('.sv-item.on').forEach(it => it.classList.remove('on'));
  $('.sv-mini', el)?.remove(); drawBoxes(); typeBar?.render();
}
// 마우스 위치를 기준으로 글꼴·크기 목록을 띄우기 위한 가짜 기준점
const ptAt = (x, y) => ({ getBoundingClientRect: () => ({ left: x, right: x, top: y, bottom: y, width: 0, height: 0 }), closest: () => null });
// 우클릭 메뉴: 글상자·고른 글자에서 잘라내기·복사·붙여넣기 등 (단축키와 같은 기능)
function onStageMenu(e){
  if (!isManga() || !NS.Type || compareOrig(e)) return;
  const o = e.target.closest('.sv-ov'), pw = e.target.closest('.sv-page');
  if (!o && !pw) return;
  e.preventDefault();
  const T = NS.Type, big = d => () => T.bumpZ(typeCtx, d), items = [];
  if (editing && o === editing.o) {
    const has = editing.sa !== editing.sb;
    items.push(
      { label: L('잘라내기', 'Cut'), key: 'Ctrl+X', dis: !has, fn: () => { const part = edCopyCore(true); if (part != null) api.Native?.clipWrite ? api.Native.clipWrite(part) : navigator.clipboard.writeText(part); } },
      { label: L('복사', 'Copy'), key: 'Ctrl+C', dis: !has, fn: () => typeCtx.copy() },
      { label: L('붙여넣기', 'Paste'), key: 'Ctrl+V', fn: () => typeCtx.paste() },
      { label: L('모두 고르기', 'Select all'), key: 'Ctrl+A', fn: () => { editing.ed.focus(); edSelect(editing.ed, 0, edRead(editing.ed).text.length); } },
      '-',
      { label: has ? L('고른 글자 글꼴…', 'Font for selection…') : L('글꼴…', 'Font…'), fn: () => T.pickFont(ptAt(e.clientX, e.clientY), typeCtx.get().style.f, f => typeCtx.apply({ f })) },
      { label: has ? L('고른 글자 크기…', 'Size for selection…') : L('글자 크기…', 'Size…'), fn: () => T.sizeList(ptAt(e.clientX, e.clientY), typeCtx.get().style.z, z => typeCtx.apply({ z })) },
      { label: L('글자 크게', 'Bigger text'), key: 'Ctrl+Shift+>', fn: big(2) },
      { label: L('글자 작게', 'Smaller text'), key: 'Ctrl+Shift+<', fn: big(-2) },
      { label: L('굵게', 'Bold'), key: 'Ctrl+B', ck: !!typeCtx.get().style.b, fn: () => typeCtx.apply({ b: typeCtx.get().style.b ? 0 : 1 }) },
      '-',
      { label: L('편집 끝내기', 'Finish editing'), key: 'Esc', fn: () => finishEdit(true) });
  } else if (o && o.dataset.i != null && st.overlay) {
    const i = +o.dataset.i;
    if (sel !== i) select(i, true);
    if (tool !== 'select' && tool !== 'text') setTool('select');
    items.push(
      { label: L('글 고치기', 'Edit text'), key: L('두 번 클릭', 'Double-click'), fn: () => editInline(i) },
      '-',
      { label: L('잘라내기', 'Cut'), key: 'Ctrl+X', fn: async () => { await copyBox(); deleteBox(); } },
      { label: L('복사', 'Copy'), key: 'Ctrl+C', fn: () => copyBox() },
      { label: L('붙여넣기', 'Paste'), key: 'Ctrl+V', fn: () => pasteBox() },
      { label: L('칸 지우기', 'Delete box'), key: 'Delete', fn: () => deleteBox() },
      '-',
      { label: L('글꼴…', 'Font…'), fn: () => T.pickFont(ptAt(e.clientX, e.clientY), typeCtx.get().style.f, f => typeCtx.apply({ f })) },
      { label: L('글자 크기…', 'Size…'), fn: () => T.sizeList(ptAt(e.clientX, e.clientY), typeCtx.get().style.z, z => typeCtx.apply({ z })) },
      { label: L('굵게', 'Bold'), key: 'Ctrl+B', ck: !!typeCtx.get().style.b, fn: () => typeCtx.apply({ b: typeCtx.get().style.b ? 0 : 1 }) },
      { label: L('글자 크게', 'Bigger text'), key: 'Ctrl+Shift+>', fn: big(2) },
      { label: L('글자 작게', 'Smaller text'), key: 'Ctrl+Shift+<', fn: big(-2) },
      { label: L('글자 크기 자동 (칸에 맞춤)', 'Auto size (fit box)'), ck: !typeCtx.get().style.z, fn: () => typeCtx.apply({ z: 0 }) });
  } else {
    items.push({ label: L('붙여넣기', 'Paste'), key: 'Ctrl+V', fn: () => pasteBox() });
  }
  T._menu(e.clientX, e.clientY, items);
}
const compareOrig = e => !!e.target.closest('.sv-page.orig');
// 고른 번역 칸 옮기기(본체) · 크기 바꾸기(오른쪽 아래 손잡이). 손을 떼면 되돌리기 한 번으로 기록
function onBoxDrag(e, o, resize){
  e.preventDefault(); e.stopPropagation();
  const ED = editing && editing.o === o ? editing : null;
  // 그림 위 칸을 잡으면 목록 글칸의 입력 초점은 놓는다 (그래야 Ctrl+C·V·화살표가 칸에 듣는다)
  if (!ED && document.activeElement?.matches?.('input, textarea, select')) document.activeElement.blur();
  const layer = o.parentElement, r = layer.getBoundingClientRect(), i = ED ? ED.i : +o.dataset.i, x = i >= 0 ? segs()[i] : null, T = NS.Type;
  const k = v => Math.round(v * 1000);
  // 글자에 맞춰 넓혀 보인 칸은 옮길 때 원래 칸(bx) 기준으로 (크기 바꾸기는 보이는 칸에서 시작)
  const g0 = !resize && o.dataset.b0 ? JSON.parse(o.dataset.b0) : null;
  const b0 = g0 ? [k(g0[0]), k(g0[1]), k(g0[0] + g0[2]), k(g0[1] + g0[3])] : [k(o.offsetLeft / r.width), k(o.offsetTop / r.height), k((o.offsetLeft + o.offsetWidth) / r.width), k((o.offsetTop + o.offsetHeight) / r.height)];
  const W0 = b0[2] - b0[0], H0 = b0[3] - b0[1], corner = resize && resize.length === 2;
  const sty0 = ED ? ED.style : T && x ? T.styleOf(x) : null;
  // 모서리: 포토샵처럼 비율을 지켜 칸과 글자를 같은 배율로 → 줄 나뉨이 그대로. 자동 크기 칸도 지금 보이는 크기에서 시작
  // 크기 바꾸기는 언제나 지금 보이는 글자 크기에서 시작 (자동 크기 칸이 변을 끄는 동안 글자를 줄이지 않게)
  const z0 = sty0?.z || (resize ? Math.round(boxZ(o) * 10) / 10 : 0);
  // 변(또는 Shift 모서리)으로 줄일 때: 지금 글자가 차지한 크기 밑으로는 줄이지 않는다 (줄이 밀려 새로 나뉘지 않게, 딱 멈춤)
  let minW = 15, minH = 15;
  if (resize) {
    const rg = document.createRange(); rg.selectNodeContents(ED ? ED.ed : (o.querySelector('.t1') || o));
    const tr = rg.getBoundingClientRect(), pad = parseFloat(getComputedStyle(o).paddingLeft) || 0;
    if (tr.width && tr.height) { minW = Math.max(15, (tr.width + 2 * pad + 2) / r.width * 1000); minH = Math.max(15, (tr.height + 2 * pad + 2) / r.height * 1000); }
  }
  $('.sv-mini', el)?.classList.add('hide');
  const keepHandles = fn => { const rh = [...o.querySelectorAll('.sv-rh, .sv-edge')]; rh.forEach(h => h.remove()); fn(); o.append(...rh); };
  const x0 = e.clientX, y0 = e.clientY; let nb = null, f = 1;
  const move = ev => {
    const dx = k((ev.clientX - x0) / r.width), dy = k((ev.clientY - y0) / r.height);
    if (!nb && Math.abs(dx) + Math.abs(dy) < 3) return;
    if (resize) {
      let l = b0[0], t = b0[1], rr = b0[2], bb = b0[3];
      if (resize.includes('w')) l += dx; if (resize.includes('e')) rr += dx;
      if (resize.includes('n')) t += dy; if (resize.includes('s')) bb += dy;
      let w = Math.max(15, rr - l), h = Math.max(15, bb - t);
      const free = corner && ev.shiftKey;                // Shift: 비율을 풀고 칸만 (글자 크기 그대로)
      if (corner && !free) { const qw = w / W0, qh = h / H0, q = Math.max(15 / Math.min(W0, H0), Math.abs(qw - 1) >= Math.abs(qh - 1) ? qw : qh); w = W0 * q; h = H0 * q; }
      const keep = !corner || free;                      // 글자 크기를 그대로 두는 크기 바꾸기
      if (keep) { w = Math.max(w, minW); h = Math.max(h, minH); }
      if (ev.altKey) { const cx = (b0[0] + b0[2]) / 2, cy = (b0[1] + b0[3]) / 2; if (resize.includes('w') || resize.includes('e')) w = Math.max(keep ? minW : 15, W0 + 2 * Math.abs(w - W0) * Math.sign(w - W0)); if (resize.includes('n') || resize.includes('s')) h = Math.max(keep ? minH : 15, H0 + 2 * Math.abs(h - H0) * Math.sign(h - H0)); l = cx - w / 2; t = cy - h / 2; }
      else { l = resize.includes('w') ? b0[2] - w : b0[0]; t = resize.includes('n') ? b0[3] - h : b0[1]; }
      nb = [l, t, l + w, t + h];
      f = corner && !free ? w / W0 : 1;
    } else { const w = W0, h = H0, nx = Math.max(-w / 2, Math.min(1000 - w / 2, b0[0] + dx)), ny = Math.max(-h / 2, Math.min(1000 - h / 2, b0[1] + dy)); nb = [nx, ny, nx + w, ny + h]; }
    Object.assign(o.style, { left: nb[0] / 10 + '%', top: nb[1] / 10 + '%', width: (nb[2] - nb[0]) / 10 + '%', height: (nb[3] - nb[1]) / 10 + '%' });
    delete o.dataset.b0;
    if (ED) keepHandles(() => { if (resize && z0) restyleEditing(T.clean({ ...sty0, z: z0 * f })); growToText(o); });
    else if (resize) fitOv(o, r.width, z0 ? T.clean({ ...sty0, z: z0 * f }) : null);
    else keepHandles(() => growToText(o));
    tip(ev, resize ? `${Math.round(nb[2] - nb[0])} × ${Math.round(nb[3] - nb[1])}${corner && z0 && f !== 1 ? ` · ${L('글자', 'text')} ${Math.round(z0 * f * 10) / 10}` : ''}` : '');
  };
  const up = () => {
    removeEventListener('mousemove', move); removeEventListener('mouseup', up); tip();
    if (!nb) { syncMini(); return; }
    dragged = true; setTimeout(() => { dragged = false; }, 0);
    const patch = { bx: nb.map(Math.round) };
    if (resize && z0 && (Math.abs(f - 1) > 0.005 || !sty0?.z)) patch.fx = T.clean({ ...sty0, z: Math.max(1, Math.round(z0 * f * 10) / 10) });   // 자동 크기 칸은 보이던 크기로 고정
    if (ED) {                                   // 고치는 중: 편집 상태와 고른 글자를 그대로 두고 칸만 바꾼다
      if (patch.fx) ED.style = patch.fx;
      if (ED.i >= 0) api.commit(resize ? L('칸 크기', 'Resize box') : L('칸 옮기기', 'Move box'), tx => tx.set(ED.i, patch), x.id);
      else ED.rb = patch.bx;
      if (editing === ED) { ED.ed.focus(); edSelect(ED.ed, ED.sa, ED.sb); }
      typeBar?.render(); return;
    }
    api.commit(resize ? (patch.fx ? L('칸·글자 크기', 'Scale box and text') : L('칸 크기', 'Resize box')) : L('칸 옮기기', 'Move box'), tx => tx.set(i, patch), x.id);
    drawBoxes(); typeBar?.render();
  };
  addEventListener('mousemove', move); addEventListener('mouseup', up);
}
// 끄는 동안 마우스 옆에 크기를 보여 준다
function tip(ev, text){
  let t = $('.sv-tip', el);
  if (!ev || !text) { t?.remove(); return; }
  if (!t) { t = document.createElement('div'); t.className = 'sv-tip'; el.append(t); }
  t.textContent = text; t.style.left = ev.clientX + 14 + 'px'; t.style.top = ev.clientY + 16 + 'px';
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
const byZ = items => { const s = segs(); return [...items].sort((a, b) => (s[a].zo ?? 0) - (s[b].zo ?? 0) || a - b); };
function boxesHTML(pg, selI, forExport){
  const sc = scan(), items = index().get(pg) || [], s = segs(); let html = '';
  const T = NS.Type;
  let stamped = false;
  if (isManga()) {
    // 겹침 순서(zo)대로 그린다: 뒤에 그린 칸이 위. 번호(목록 순서)는 그대로
    byZ(items).forEach(i => {
      const k = items.indexOf(i), x = s[i], b = x.ln && sc.L[x.ln[0]]; if (!b || b[0] !== pg) return;
      if (x.hv && st.overlay) return;                     // 레이어 목록에서 숨긴 글상자
      const on = i === selI ? ' on' : '';
      const text = x.t.trim(), clean = st.overlay && (x.free || st.erase || (!forExport && cleanShown()));   // 글자 지우기를 켰으면 번역 칸은 늘 투명
      if (forExport && !text) return;
      if (st.overlay && (text || clean)) {
        // 처음 얹는 칸은 ‘지금 글자 설정’으로 시작한다 (그 뒤 설정을 바꿔도 이 칸은 그대로)
        if (T && !x.fx && text) { x.fx = T.cur(); stamped = true; }
        const box = x.bx ? `left:${x.bx[0] / 10}%;top:${x.bx[1] / 10}%;width:${(x.bx[2] - x.bx[0]) / 10}%;height:${(x.bx[3] - x.bx[1]) / 10}%` : boxStyle(b, 1.8);
        const rs = text && x.rs && x.rsT === x.t ? x.rs : null;
        html += `<div class="sv-ov${clean ? ' clean' : ''}${text ? '' : ' src'}${on}" data-i="${i}" style="${box}">${T ? T.textHTML(text || x.s, rs) : api.esc(text || x.s)}${on && !forExport ? HANDLES() + ROTH(x) : ''}</div>`;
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
// 고른 칸의 손잡이 8개: 모서리 = 글자도 같이 크기 조절, 변 = 칸만 (글자는 줄바꿈), Shift = 비율 유지, Alt = 가운데 기준
const HANDLES = () => ['n', 'e', 's', 'w'].map(h => `<i class="sv-rh sv-side s-${h}" data-h="${h}"></i>`).join('') + ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map(h => `<i class="sv-rh h-${h}" data-h="${h}" title="${api.esc(h.length === 2 ? L('모서리: 칸과 글자를 함께 키우고 줄입니다 · Shift 비율 유지 · Alt 가운데 기준', 'Corner: scale the box and the text · Shift keep ratio · Alt from center') : L('변: 칸 크기만 바꿉니다 (글자는 줄바꿈) · Alt 가운데 기준', 'Edge: resize the box only (text reflows) · Alt from center'))}"></i>`).join('');
// 회전 손잡이 (클립 스튜디오의 각도기처럼 칸 위에): 잡고 끌면 돌아간다
const ROTH = x => `<i class="sv-rot" style="transform:translateX(-50%) rotate(${x.ef?.rot || 0}deg)" title="${api.esc(L('끌어서 글상자 회전 · Shift 15°씩 · 두 번 누르면 0°', 'Drag to rotate the text box · Shift 15° steps · double-click for 0°'))}">◀<b>⟳</b>▶</i>`;
function drawBoxes(){
  const layer = $('.sv-layer', el), sc = scan(); if (!layer || !sc) return;
  if (editing) {                                           // 글을 고치는 동안에는 다시 그리지 않는다 — 확대·축소만 글자 크기에 맞춰 준다
    const E = editing, pw = layer.clientWidth || 800;
    if (E.pw && Math.abs(E.pw - pw) > 0.5) {
      const f = parseFloat(E.o.style.fontSize) || 0;
      NS.Type?.applyCss(E.o, E.style, pw);
      if (!E.style.z && f) E.o.style.fontSize = (f * pw / E.pw).toFixed(2) + 'px';
      growToText?.(E.o);
    }
    E.pw = pw; return;
  }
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
  o.querySelector(':scope > .sv-efw')?.remove(); o.classList.remove('fxon');
  const rh = [...o.querySelectorAll('.sv-rh, .sv-rot')]; rh.forEach(h => h.remove());
  // 자동 크기의 위·아래 한계는 쪽 폭에 비례 (쪽 폭 600px 기준): 확대·축소·창 크기·내보내기 어디서나 그림에 대한 글자 크기가 같다
  try { if (!stl?.z) autoSize(o, pw / 600); growToText(o); } finally { o.append(...rh); }
  // 글자 효과(뒤틀기·회전·부분 지우기·잔상·흔들림): 화면이면 화면 배율로, 내보내기면 그림 크기 그대로
  if (NS.Fx && x && !o.classList.contains('editing')) {
    const onStage = !!o.closest('#svStage'), warp = onStage && NS.Fx.mode() === 'warp' && +o.dataset.i === sel;
    if (NS.Fx.has(x.ef) || warp) NS.Fx.paint(o, x.ef, { scale: onStage ? devicePixelRatio : 1, edit: warp, grid: st.fxGrid });
  }
}
// 글자가 칸보다 크면 칸을 글자에 맞춰 넓힌다 (클립 스튜디오의 글상자처럼 글자가 잘리지 않게).
// 저장된 칸(bx)은 그대로 두고 화면·내보내기에서만 넓히므로, 글자를 줄이면 원래 칸으로 돌아온다
function growToText(o){
  const t = o.querySelector('.tp-txt') || o.firstElementChild, host = o.offsetParent; if (!t || !host) return;
  const sw = [...t.children].reduce((m, c) => Math.max(m, parseFloat(getComputedStyle(c).webkitTextStrokeWidth) || 0), 0);
  const pad = Math.min(3 + sw / 2, 1 + parseFloat(getComputedStyle(o).fontSize) * 0.12), W = host.clientWidth, H = host.clientHeight;   // 여백은 글자 크기에 비례 (줄여도 줄 나뉨이 그대로)
  const over = () => {
    // 글 상자(블록) 폭이 아니라 실제 글자가 차지한 범위로 잰다 (그래야 칸을 줄일 때 쓸데없이 넓혀 줄이 새로 나뉘지 않는다)
    const or = o.getBoundingClientRect(), rg = document.createRange(); rg.selectNodeContents(t.querySelector('.t1') || t);
    const rr = rg.getBoundingClientRect(), tr = rr.width || rr.height ? rr : t.getBoundingClientRect();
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
  const top = Math.min(26 * k, Math.max(10 * k, o.clientHeight * 0.2)), step = Math.max(0.25, k * 0.5), over = () => o.scrollHeight > o.clientHeight + 1 || o.scrollWidth > o.clientWidth + 1;
  const fit = min => { let fs = top; o.style.fontSize = fs + 'px'; while (fs > min && over()) { fs -= step; o.style.fontSize = fs + 'px'; } return !over(); };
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
  o.querySelectorAll('.sv-rh').forEach(h => h.remove());
  o.innerHTML = '<div class="sv-ed" contenteditable="plaintext-only" spellcheck="false"></div>' + HANDLES() + ['t', 'r', 'b', 'l'].map(d => `<i class="sv-edge e-${d}" title="${L('끌어서 칸 옮기기 (Ctrl+끌기는 어디서나)', 'Drag to move the box (Ctrl+drag anywhere)')}"></i>`).join('');   // 변 바로 바깥 띠: 옮기기
  const ed = o.firstChild, text0 = x ? (x.t || x.s || '') : '';
  const rs0 = x?.t && x.rs && x.rsT === x.t ? x.rs : null;
  editing = { i, o, ed, rb, auto: !style.z, style, sa: 0, sb: 0, rs0: JSON.stringify(rs0 || null) };
  edWrite(ed, text0, stylesFromRuns(text0, rs0));
  restyleEditing(style, fs);
  ed.focus();
  const sel_ = getSelection(); sel_.selectAllChildren(ed); if (x?.t) sel_.collapseToEnd();
  ed.addEventListener('copy', ev => edCopy(ev, false));
  ed.addEventListener('cut', ev => edCopy(ev, true));
  ed.addEventListener('paste', edPaste);
  ed.addEventListener('blur', () => setTimeout(() => { if (editing?.ed === ed && !document.activeElement?.closest?.('.tp-bar, .tp-pop, .tp-menu, .tp-sizes, .sv-mini')) finishEdit(true); }, 0));
}
// ---------- 글상자 안 부분 꾸미기 ----------
// 글을 글자마다의 꾸미기(없으면 null) 배열로 다루고, 고칠 때마다 편집 칸을 다시 그린다
function stylesFromRuns(t, rs){
  const a = new Array(t.length).fill(null);
  for (const [s0, e0, r] of rs || []) for (let k = s0; k < e0 && k < t.length; k++) a[k] = r;
  return a;
}
function runsFromStyles(st_){
  const out = []; let k = 0;
  while (k < st_.length) {
    const r = st_[k], j0 = k; const key = JSON.stringify(r);
    while (k < st_.length && JSON.stringify(st_[k]) === key) k++;
    if (r && Object.keys(r).length) out.push([j0, k, r]);
  }
  return out;
}
// 편집 칸 → { text, styles }
function edRead(root){
  let text = ''; const sty = [];
  const walk = (n, r) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) { text += c.nodeValue; for (let k = 0; k < c.nodeValue.length; k++) sty.push(r); }
      else if (c.nodeName === 'BR') { text += '\n'; sty.push(r); }
      else if (c.nodeType === 1) { const r2 = c.dataset?.r ? JSON.parse(c.dataset.r) : r; if (c.nodeName === 'DIV' && text && !text.endsWith('\n')) { text += '\n'; sty.push(r); } walk(c, r2); }
    }
  };
  walk(root, null);
  return { text, styles: sty };
}
function edWrite(ed, text, sty){
  const T = NS.Type; let h = '', k = 0;
  while (k < text.length) {
    const r = sty[k], key = JSON.stringify(r), j0 = k;
    while (k < text.length && JSON.stringify(sty[k]) === key) k++;
    const chunk = api.esc(text.slice(j0, k));
    h += r ? `<span data-r="${api.esc(key)}" style="${api.esc(T.runCss(r, true))}">${chunk}</span>` : chunk;
  }
  ed.innerHTML = h;
}
// DOM 위치 ↔ 글 위치
function edOffset(ed, node, off){
  const rg = document.createRange(); rg.setStart(ed, 0);
  try { rg.setEnd(node, off); } catch { return 0; }
  const d = document.createElement('div'); d.append(rg.cloneContents());
  return edRead(d).text.length;
}
function edPos(ed, off){
  let left = off, last = null;
  const walk = n => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) { last = c; if (left <= c.nodeValue.length) return [c, left]; left -= c.nodeValue.length; }
      else if (c.nodeName === 'BR') { if (left === 0) return [n, [...n.childNodes].indexOf(c)]; left -= 1; }
      else if (c.nodeType === 1) { const r = walk(c); if (r) return r; }
    }
    return null;
  };
  return walk(ed) || (last ? [last, last.nodeValue.length] : [ed, ed.childNodes.length]);
}
function edSelect(ed, a, b){
  const [n1, o1] = edPos(ed, a), [n2, o2] = edPos(ed, b), rg = document.createRange();
  rg.setStart(n1, o1); rg.setEnd(n2, o2);
  const s_ = getSelection(); s_.removeAllRanges(); s_.addRange(rg);
}
// 편집 칸 안에서 고른 범위를 기억해 둔다 (글자 막대를 누르면 선택이 풀리므로)
document.addEventListener('selectionchange', () => {
  const E = editing; if (!E) return;
  const s_ = getSelection(); if (!s_.rangeCount) return;
  const rg = s_.getRangeAt(0); if (!E.ed.contains(rg.startContainer) && rg.startContainer !== E.ed) return;
  const a = edOffset(E.ed, rg.startContainer, rg.startOffset), b = edOffset(E.ed, rg.endContainer, rg.endOffset);
  if (a === E.sa && b === E.sb) return;
  E.sa = Math.min(a, b); E.sb = Math.max(a, b);
  clearTimeout(E.bt); E.bt = setTimeout(() => { if (editing !== E) return; if (!document.activeElement?.closest?.('.tp-bar, .sv-mini')) typeBar?.render(); else syncMini(); }, 120);
});
// 칸 글자 크기(쪽 폭의 1/1000 단위): 고정이면 그 값, 자동이면 지금 보이는 크기
function boxZ(o){ const pw = $('.sv-layer', el)?.clientWidth || 800; return parseFloat(getComputedStyle(o).fontSize) * 1000 / pw; }
const RUN_KEYS = ['f', 'c', 'b'];
// 고른 글자에 꾸미기(f 글꼴 · z 크기 · c 색 · b 굵게)를 입힌다
function styleSelection(patch){
  const E = editing, { ed, o } = E, bz = boxZ(o), base = E.style;
  const { text, styles } = edRead(ed), a = E.sa, b = E.sb;
  for (let k = a; k < b; k++) {
    const r = { ...(styles[k] || {}) };
    for (const key of RUN_KEYS) if (key in patch) { if (patch[key] === base[key]) delete r[key]; else r[key] = patch[key]; }
    if ('z' in patch) { const kk = patch.z ? Math.round(patch.z / bz * 1000) / 1000 : 0; if (!kk || Math.abs(kk - 1) < 0.01) delete r.k; else r.k = kk; }
    styles[k] = Object.keys(r).length ? r : null;
  }
  edWrite(ed, text, styles);
  ed.focus(); edSelect(ed, a, b);
  growToText(o);
}
// 고른 글자의 꾸미기 = 칸 꾸미기 + 고른 첫 글자의 부분 꾸미기
function selStyle(){
  const E = editing, { text, styles } = edRead(E.ed), r = styles[Math.min(E.sa, text.length - 1)] || {};
  const st0 = { ...E.style };
  for (const key of RUN_KEYS) if (r[key] != null) st0[key] = r[key];
  if (r.k || E.style.z) st0.z = Math.round(boxZ(E.o) * (r.k || 1) * 10) / 10;
  return st0;
}
// 복사: 글을 고치는 중이면 고른 부분만, 그 꾸미기(글꼴·크기·색) 그대로
let textClip = null;            // { text, chars: [{f,z,c,b}…], box: 칸 꾸미기 } 또는 { box: 통째로 복사한 칸 }
function edCopy(ev, cut){
  const part = edCopyCore(cut); if (part == null) return;
  ev.clipboardData.setData('text/plain', part); ev.preventDefault();
}
function edCopyCore(cut){
  const E = editing; if (!E || E.sa === E.sb) return null;
  const { text, styles } = edRead(E.ed), bz = boxZ(E.o), part = text.slice(E.sa, E.sb);
  textClip = { text: part, style: E.style, chars: styles.slice(E.sa, E.sb).map(r => ({ f: r?.f ?? E.style.f, c: r?.c ?? E.style.c, b: r?.b ?? E.style.b, z: Math.round(bz * (r?.k || 1) * 10) / 10 })) };
  if (cut) { const a = E.sa; edWrite(E.ed, text.slice(0, E.sa) + text.slice(E.sb), [...styles.slice(0, E.sa), ...styles.slice(E.sb)]); E.ed.focus(); edSelect(E.ed, a, a); }
  return part;
}
// 붙여넣기: 이 앱에서 복사한 글이면 꾸미기도 그대로 (이 칸의 크기에 맞춰 바꿔서)
function edPaste(ev){
  const t = ev.clipboardData.getData('text/plain');
  if (edPasteText(t, false)) ev.preventDefault();
}
// plain: 이 앱에서 복사한 글이 아니어도 (버튼으로 붙여 넣을 때) 그냥 글로 넣는다
function edPasteText(t, plain){
  const E = editing; t = (t || '').replace(/\r\n/g, '\n'); if (!E || !t) return false;
  const mine = textClip?.chars && textClip.text === t;           // 다른 곳에서 복사한 글은 보통 붙여넣기
  if (!mine && !plain) return false;
  const { text, styles } = edRead(E.ed), bz = boxZ(E.o), base = E.style;
  const ins = !mine ? t.split('').map(() => null) : textClip.chars.map(c => { const r = {}; for (const key of RUN_KEYS) if (c[key] !== base[key]) r[key] = c[key]; const kk = Math.round(c.z / bz * 1000) / 1000; if (Math.abs(kk - 1) >= 0.01) r.k = kk; return Object.keys(r).length ? r : null; });
  const a = E.sa;
  edWrite(E.ed, text.slice(0, a) + t + text.slice(E.sb), [...styles.slice(0, a), ...ins, ...styles.slice(E.sb)]);
  E.ed.focus(); edSelect(E.ed, a + t.length, a + t.length); growToText(E.o);
  return true;
}
function restyleEditing(style, fs){
  const E = editing; if (!E) return;
  const layer = $('.sv-layer', el), pw = layer.clientWidth || 800;
  NS.Type.applyCss(E.o, style, pw); E.pw = pw;
  if (!style.z) E.o.style.fontSize = fs || (pw * 0.028).toFixed(2) + 'px';
}
function finishEdit(ok){
  const E = editing; if (!E) return; editing = null;
  const rd = edRead(E.ed); let v = rd.text; const sty = rd.styles;
  while (v.endsWith('\n')) { v = v.slice(0, -1); sty.pop(); }
  const rs = runsFromStyles(sty.slice(0, v.length)), rsP = rs.length ? { rs, rsT: v } : { rs: undefined, rsT: undefined };
  if (ok && E.i >= 0) {
    const x = segs()[E.i];
    if (x && (v !== x.t || JSON.stringify(rs.length ? rs : null) !== E.rs0)) api.commit(L('글 고치기', 'Edit text'), tx => tx.set(E.i, { t: v, st: v.trim() ? (v === x.a ? 1 : 2) : 0, ...rsP }), x.id);
  } else if (ok && v.trim()) {
    const sc = scan(), li = sc.L.push([page, ...E.rb]) - 1, here = index().get(page) || [];
    const at = here.length ? here[here.length - 1] + 1 : segs().findIndex(y => y.ln && sc.L[y.ln[0]] && sc.L[y.ln[0]][0] > page);
    const pos = at < 0 ? segs().length : at;
    const seg = { id: (crypto.randomUUID?.() || String(Date.now() + Math.random())).replace(/-/g, '').slice(0, 8), s: '', t: v, a: '', st: 2, g: 1, h: false, ln: [li, li], bx: E.rb.slice(), fx: NS.Type.clean(E.style), free: 1, ...(rs.length ? rsP : {}) };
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
    const { boxes, key } = pageBoxes(c, pg), done = erased.get(key) || await erasedFromDisk(key);   // 이미 지운 쪽이면 그대로 쓴다
    if (done) base = done;
    else if (boxes.length) {
      const urls = await urlsFor(!!st.fill);
      if (urls) { const r = await NS.Manga.erasePage(c, boxes, urls, { ai: !!st.fill }); base = document.createElement('canvas'); base.width = r.bitmap.width; base.height = r.bitmap.height; base.getContext('2d').drawImage(r.bitmap, 0, 0); r.bitmap.close?.(); erasedToDisk(key, base); }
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
  m.innerHTML = `<button data-x="one">${L('이 쪽을 PNG로 저장…', 'Save this page as PNG…')}</button><button data-x="all">${L('모든 쪽을 폴더에 PNG로 저장…', 'Save all pages to a folder…')}</button><button data-x="zip">${L('이 화 전체를 ZIP으로 저장… (쪽마다 PNG)', 'Save the whole episode as ZIP… (PNG pages)')}</button><button data-x="pdf">${L('이 화 전체를 PDF로 저장…', 'Save the whole episode as PDF…')}</button>`;
  el.append(m); const r = btn.getBoundingClientRect(); Object.assign(m.style, { left: Math.min(innerWidth - 240, r.left) + 'px', top: r.bottom + 4 + 'px' });
  const close = () => { m.remove(); removeEventListener('mousedown', out, true); };
  const out = ev => { if (!m.contains(ev.target)) close(); };
  addEventListener('mousedown', out, true);
  m.onclick = ev => { const x = ev.target.closest('[data-x]')?.dataset.x; if (!x) return; close(); finishEdit(true); if (x === 'zip' || x === 'pdf') return NS.Draw.exportBundle(pages(), x); NS.Draw.exportPages(x === 'one' ? [page] : pages(), x === 'all'); };
}
const drawHooks = {
  api: () => api, scan, segs, proj, page: () => page, st: () => st, save,
  visible: () => open && isManga(), erasedShown: () => cleanShown(),
  // 레이어 목록은 위에 있는 칸부터
  textBoxes: () => isManga() ? byZ(itemsHere()).reverse().filter(i => segs()[i].t?.trim()).map(i => ({ i, text: segs()[i].t, hv: !!segs()[i].hv, sel: i === sel })) : [],
  refreshBoxes: () => drawBoxes(),
  selectBox: i => { if (tool !== 'select' && tool !== 'text') setTool('select'); if (!st.overlay) { st.overlay = true; save(); layout(true); draw(); } select(i); },
  healUrls: async () => (eraseUrls = eraseUrls || await NS.Manga.ensureModels(['ocr', 'erase'], L('AI 지우개는 지우기 모델(만화로 학습한 LaMa)을 씁니다.', 'The AI eraser uses the erasing model (LaMa trained on manga).'))),
  redrawText: () => drawBoxes(), tool: () => tool, setTool, prevTool: () => prevTool, exportParts,
  progress: msg => { const r = $('#svEraseRun', el); if (msg) { r.hidden = false; r.textContent = msg; } else { r.hidden = !erasing; if (erasing) r.textContent = L('원래 글자 지우는 중…', 'Erasing the lettering…'); } },
};
// 글자 효과 (ocr-fx.js)
const fxHooks = {
  sel: () => sel, segs, st: () => st, save, tip,
  boxEl: i => $(`#svStage .sv-ov[data-i="${i}"]`, el),
  visible: () => open && isManga() && !!st.overlay,
  redraw: () => drawBoxes(),
  commit: (i, ef, label) => { const x = segs()[i]; if (!x) return; api.commit(label, tx => tx.set(i, { ef }), x.id); drawBoxes(); NS.Fx.renderPanel(); },
};
// ---------- 글자 설정 막대 (ocr-type.js) ----------
let typeBar = null;
const typeCtx = {
  get(){
    if (editing && editing.sa !== editing.sb) return { style: selStyle(), n: 1, part: true };      // 글상자 안에서 고른 글자
    if (editing && editing.i < 0) return { style: editing.style, n: 0 };
    const x = sel >= 0 && st.overlay ? segs()[sel] : null; return x && x.t?.trim() ? { style: NS.Type.styleOf(x), n: 1 } : { style: NS.Type.cur(), n: 0 };
  },
  // 지금 보이는 글자 크기 (자동 크기 칸에서 키우기·줄이기를 시작할 값)
  size(){ const o = editing?.o || (sel >= 0 ? $(`.sv-ov[data-i="${sel}"]`, el) : null); return o ? boxZ(o) : 0; },
  apply(patch, whole){
    const T = NS.Type;
    // 글상자 안에서 글자를 골랐으면 글꼴·크기·색·굵게는 그 글자에만
    if (editing && editing.sa !== editing.sb && !whole) {
      const part = {}, rest = {};
      for (const [k_, v] of Object.entries(patch)) (['f', 'z', 'c', 'b'].includes(k_) ? part : rest)[k_] = v;
      if (Object.keys(part).length) styleSelection(part);
      if (!Object.keys(rest).length) { typeBar?.render(); return; }
      patch = rest;
    }
    const { n } = editing && editing.sa !== editing.sb ? { n: editing.i >= 0 ? 1 : 0 } : typeCtx.get();
    const style = editing ? editing.style : typeCtx.get().style, next = T.clean(whole ? patch : { ...style, ...patch });
    if (n && !editing) { const x = segs()[sel]; api.commit(L('글자 설정', 'Text style'), tx => tx.set(sel, { fx: next }), x.id); }
    else if (editing && editing.i >= 0) { const x = segs()[editing.i]; api.commit(L('글자 설정', 'Text style'), tx => tx.set(editing.i, { fx: next }), x.id); }
    T.setCur(next);                    // 마지막으로 쓴 설정을 이어서 쓴다 (껐다 켜도 유지)
    if (editing) { editing.style = next; restyleEditing(next, editing.o.style.fontSize); growToText(editing.o); editing.ed.focus(); edSelect(editing.ed, editing.sa, editing.sb); }
    drawBoxes(); typeBar?.render();
  },
  preview(patch){
    if (editing) return;
    if (sel < 0) return;
    const o = $(`.sv-ov[data-i="${sel}"]`, el); if (!o) return;
    fitOv(o, $('.sv-layer', el).clientWidth, NS.Type.clean({ ...typeCtx.get().style, ...patch }));
  },
  del(){ return deleteBox(); },
  copy(){
    if (editing) { const part = edCopyCore(false); if (part != null) { api.Native?.clipWrite ? api.Native.clipWrite(part) : navigator.clipboard.writeText(part); api.toast(L('고른 글자를 복사했습니다.', 'Copied the selected text.'), 'ok', 1200); } editing?.ed.focus(); return; }
    return copyBox();
  },
  async paste(){
    if (editing) { const E = editing; let t = ''; try { t = (api.Native?.clipRead ? await api.Native.clipRead() : await navigator.clipboard.readText()) || ''; } catch {} if (editing === E) { E.ed.focus(); edSelect(E.ed, E.sa, E.sb); edPasteText(t, true); } return; }
    return pasteBox();
  },
  canCopy(){ return editing ? editing.sa !== editing.sb : sel >= 0 && st.overlay; },
};
function deleteBox(){
  if (sel < 0 || !st.overlay) return;
  if (state().running) return api.toast(L('번역이 진행 중일 때는 뺄 수 없습니다.', 'Cannot remove while translating.'));
  const i = sel; if (segs().length <= 1) return;
  finishEdit(true);
  if (api.commit(L('글상자 지우기', 'Delete text box'), tx => tx.splice(i, 1))) { sel = -1; listKey = ''; syncList(); typeBar?.render(); api.toast(L('글상자를 지웠습니다. Ctrl+Z로 되돌릴 수 있습니다.', 'Text box deleted. Ctrl+Z to undo.')); }
}
// 글상자 통째로 복사 (글꼴·크기·꾸미기 그대로). 글은 다른 프로그램에도 붙여 넣을 수 있게 클립보드에도
async function copyBox(){
  const x = sel >= 0 ? segs()[sel] : null; if (!x || !x.t?.trim()) return;
  const o = $(`.sv-ov[data-i="${sel}"]`, el), sc = scan(), b = x.ln && sc.L[x.ln[0]];
  const bx = x.bx || (b ? [b[1], b[2], b[3], b[4]] : [400, 400, 600, 500]);
  textClip = { text: x.t, box: { t: x.t, fx: NS.Type.styleOf(x), rs: x.rs && x.rsT === x.t ? x.rs : null, bx, z: o ? boxZ(o) : 0 } };
  try { if (api.Native?.clipWrite) await api.Native.clipWrite(x.t); else await navigator.clipboard.writeText(x.t); } catch {}
  api.toast(L('글상자를 복사했습니다. Ctrl+V로 붙여 넣습니다.', 'Text box copied. Ctrl+V to paste.'), 'ok', 1500);
}
// 붙여넣기: 이 앱에서 복사한 글상자·글이면 꾸미기 그대로 새 글상자로, 다른 곳의 글이면 지금 글자 설정으로
async function pasteBox(){
  if (!isManga() || !proj()) return;
  let t = '';
  try { t = (api.Native?.clipRead ? await api.Native.clipRead() : await navigator.clipboard.readText()) || ''; } catch {}
  t = t.replace(/\r\n/g, '\n').replace(/\n+$/, '');
  const T = NS.Type, mine = textClip && textClip.text === t ? textClip : null;
  if (!t.trim() && !mine) return api.toast(L('붙여 넣을 글이 없습니다.', 'Nothing to paste.'));
  let fx, rs = null, bx, text = t;
  if (mine?.box) {
    const B = mine.box; fx = T.clean(B.fx); rs = B.rs; text = B.t;
    if (!fx.z && B.z) fx.z = Math.round(B.z * 10) / 10;          // 자동 크기였으면 복사할 때 보이던 크기로 고정
    const same = segs().some(y => y.bx && JSON.stringify(y.bx) === JSON.stringify(B.bx) && (index().get(page) || []).includes(segs().indexOf(y)));
    const d = same ? 20 : 0; bx = [B.bx[0] + d, B.bx[1] + d, B.bx[2] + d, B.bx[3] + d];
  } else if (mine?.chars) {
    // 글상자 안에서 고른 글: 첫 글자의 꾸미기를 칸 꾸미기로, 나머지 차이는 부분 꾸미기로
    const c0 = mine.chars[0]; fx = T.clean({ ...mine.style, f: c0.f, c: c0.c, b: c0.b, z: c0.z });
    const sty = mine.chars.map(c => { const r = {}; for (const key of RUN_KEYS) if (c[key] !== fx[key]) r[key] = c[key]; if (Math.abs(c.z / fx.z - 1) >= 0.01) r.k = Math.round(c.z / fx.z * 1000) / 1000; return Object.keys(r).length ? r : null; });
    const r_ = runsFromStyles(sty); rs = r_.length ? r_ : null;
  } else fx = T.cur();
  if (!bx) {                                                      // 지금 보이는 곳 가운데에
    const stage = $('#svStage', el), wrap = $('.sv-page:not(.orig)', el); if (!wrap) return;
    const sr = stage.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
    const cx = Math.round(Math.min(1, Math.max(0, (sr.left + sr.width / 2 - wr.left) / wr.width)) * 1000), cy = Math.round(Math.min(1, Math.max(0, (sr.top + sr.height / 2 - wr.top) / wr.height)) * 1000);
    bx = [Math.max(0, cx - 110), Math.max(0, cy - 55), Math.min(1000, cx + 110), Math.min(1000, cy + 55)];
  }
  if (!st.overlay) { st.overlay = true; save(); layout(true); }
  const sc = scan(), li = sc.L.push([page, ...bx]) - 1, here = index().get(page) || [];
  const at = here.length ? here[here.length - 1] + 1 : segs().findIndex(y => y.ln && sc.L[y.ln[0]] && sc.L[y.ln[0]][0] > page);
  const pos = at < 0 ? segs().length : at;
  const seg = { id: (crypto.randomUUID?.() || String(Date.now() + Math.random())).replace(/-/g, '').slice(0, 8), s: '', t: text, a: '', st: 2, g: 1, h: false, ln: [li, li], bx, fx, free: 1, ...(rs ? { rs, rsT: text } : {}) };
  api.commit(L('붙여넣기', 'Paste'), tx => tx.splice(pos, 0, [seg]));
  if (tool !== 'select') setTool('select');
  sel = pos; listKey = ''; syncList(); drawBoxes(); typeBar?.render();
}
// 화살표: 고른 글상자를 조금씩 옮긴다 (Shift 크게)
function nudge(dx, dy){
  const x = segs()[sel], o = $(`.sv-ov[data-i="${sel}"]`, el); if (!x || !o) return;
  const g = o.dataset.b0 ? JSON.parse(o.dataset.b0) : null, layer = o.parentElement, W = layer.clientWidth, H = layer.clientHeight;
  const b = x.bx || (g ? [g[0] * 1000, g[1] * 1000, (g[0] + g[2]) * 1000, (g[1] + g[3]) * 1000] : [o.offsetLeft / W * 1000, o.offsetTop / H * 1000, (o.offsetLeft + o.offsetWidth) / W * 1000, (o.offsetTop + o.offsetHeight) / H * 1000]).map(Math.round);
  api.commit(L('칸 옮기기', 'Move box'), tx => tx.set(sel, { bx: [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy] }), x.id);
  drawBoxes();
}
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
  const fk = sel + '|' + items.map(i => JSON.stringify([s[i].fx || 0, s[i].bx || 0, s[i].hv || 0, s[i].zo || 0, s[i].rs || 0, s[i].ef || 0])).join();
  if (fk !== fxKey) { const first = !fxKey; fxKey = fk; if (!first) { changed = true; typeBar?.render(); } }
  if (changed && st.overlay) drawBoxes();
}
let fxKey = '';
function syncTop(){
  const p = proj(), s = segs(), ps = pages(), here = itemsHere(); let all = 0, mine = 0;
  for (let i = 0; i < s.length; i++) if (s[i].st === 0) all++;
  for (const i of here) if (s[i].st === 0) mine++;
  const run = state().running, info = state().runInfo;
  const hs = api.hist?.() || { u: 0, r: 0 };
  const key = [p.title, page, ps.length, all, mine, run, run ? info?.done : 0, hs.u, hs.r].join('|');
  if (key === topKey) return; topKey = key;
  $('#svUndo', el).disabled = !hs.u; $('#svRedo', el).disabled = !hs.r;
  // 제목 자리에 서재 경로: 서재 › 작품(단편·분류 안 됨) › 화 — 누르면 서재의 그 자리로
  { const t = $('#svTitle', el), E = api.esc, cb = (to, label, x = '') => `<button class="sv-cb" data-crumb="${to}"${x}>${label}</button>`;
    t.innerHTML = NS.Lib ? cb('home', L('서재', 'Library')) + ' › ' + (p.series ? cb('series', E(p.series), ` data-s="${E(p.series)}"`) + ' › ' + cb('ep', E(p.ep || p.title)) : (p.oneshot ? cb('short', L('단편', 'One-shots')) : cb('none', L('분류 안 됨', 'Unsorted'))) + ' › ' + cb('ep', E(p.title))) : E(p.title);
    t.title = p.title; }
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
    const paths = files.map(f => f.duetPath || api.Native?.pathForFile?.(f) || '');
    if (paths.every(Boolean)) { sc.files = paths; sc.names = files.map(f => f.name); api.touch(); }
  } else {
    files = files.filter(NS._isPdf).slice(0, 1); if (!files.length) return;
    const path = api.Native?.pathForFile?.(files[0]); if (path) { sc.path = path; sc.name = files[0].name; api.touch(); }
  }
  NS._held.set(p.id, files); closeSrc(); draw();
}
function onClick(e){
  const cr = e.target.closest('[data-crumb]');
  if (cr) { const p = proj(); finishEdit?.(true); return NS.Lib?.goFrom(cr.dataset.crumb, cr.dataset.s, p?.id); }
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
  if (a === 'ocrPg') return NS._ocrPages?.(proj().id, [page]);
  if (a === 'finPg') { const pg = page; b.blur(); return NS.Lib?.setFinPages?.(proj().id, [pg], !scan()?.fin?.[pg - 1]).then(() => syncOcrBtn()); }
  if (a === 'trashPg') return NS.Lib?.trashPages?.(proj().id, [page]);
  if (a === 'compare') { compareOverride = !compareOn(); layout(true); return draw(); }
  if (a === 'export') return exportMenu(b);
  if (a === 'erase') { st.erase = !st.erase; if (st.erase && !st.overlay) st.overlay = true; save(); layout(true); return draw(); }
  if (a === 'fill') { b.blur(); st.fill = !st.fill; save(); layout(true); return showErased(seq); }
  if (a === 'show') { st.show = b.dataset.v; save(); return layout(true); }
  if (a === 'relink') return relink();
  if (a === 'pick') return select(i);
  if (a === 'stop') return api.stop();
  if (a === 'undo' || a === 'redo') { finishEdit(true); return a === 'undo' ? api.undo?.() : api.redo?.(); }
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
  $('.sv-mini', el)?.classList.add('hide'); clearTimeout(miniT); miniT = setTimeout(syncMini, 180);
}
function onWheel(e){
  // 만화: 클립스튜디오처럼 휠 = 마우스가 있는 곳을 중심으로 확대·축소. Shift+휠 = 위아래로 보기 (끝이면 쪽 넘기기)
  const manga = isManga();
  if (e.ctrlKey || (manga && !e.shiftKey && !e.altKey)) {
    e.preventDefault();
    const d = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;               // 터치패드의 잔 움직임도 부드럽게
    return zoomAt(st.zoom * Math.pow(1.0018, -Math.max(-120, Math.min(120, d))), e.clientX, e.clientY);
  }
  const stage = e.currentTarget;
  if (manga && e.shiftKey) {
    e.preventDefault();
    const dy = e.deltaY || e.deltaX;
    if (stage.scrollHeight > stage.clientHeight + 2) {
      const atEnd = dy > 0 ? stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 2 : stage.scrollTop <= 0;
      if (!atEnd) { stage.scrollTop += dy; return; }
    }
    if (Math.abs(dy) < 4 || performance.now() - lastWheel < 260) return; lastWheel = performance.now();
    return step(dy > 0 ? 1 : -1);
  }
  // 쪽이 화면에 다 들어와 있으면 휠로 쪽을 넘긴다
  if (stage.scrollHeight > stage.clientHeight + 2 || Math.abs(e.deltaY) < 4) return;
  e.preventDefault();
  if (performance.now() - lastWheel < 260) return; lastWheel = performance.now();
  step(e.deltaY > 0 ? 1 : -1);
}
// 뷰어가 열려 있는 동안의 키. 원본 앱의 단축키(새 번역·검색 등)는 가려진 화면에 작용하므로 막고, 저장·되돌리기만 넘긴다
function onKey(e){
  if (!open || document.querySelector('.scrim, .pop')) return;
  const t = e.target, field = (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '') && !/^(range|checkbox|radio|button|color)$/.test(t.type || '')) || !!t.isContentEditable, ctrl = e.ctrlKey || e.metaKey, k = e.key;
  if (ctrl && k.toLowerCase() === 's') return;
  if (ctrl && (!field || !el.contains(t)) && /^[zy]$/i.test(k)) return;      // 뷰어 밖(뒤의 번역 칸)에 초점이 남아 있어도 앱의 되돌리기
  e.stopPropagation();
  if (e.isComposing || e.keyCode === 229) return;
  // 글상자 안에서 글을 고치는 중 (이 처리기가 먼저 받으므로 여기서 다룬다)
  if (editing && t === editing.ed) {
    if (k === 'Escape' || (k === 'Enter' && ctrl)) { e.preventDefault(); return finishEdit(true); }
    if (ctrl && !e.shiftKey && k.toLowerCase() === 'b') { e.preventDefault(); return typeCtx.apply({ b: typeCtx.get().style.b ? 0 : 1 }); }
    if (ctrl && e.shiftKey && /^[<>,.]$/.test(k)) { e.preventDefault(); return NS.Type.bumpZ(typeCtx, (/[>.]/.test(k) ? 2 : -2) * (e.altKey ? 5 : 1)); }
    if (ctrl && /^[zy]$/i.test(k)) return;              // 글 안의 되돌리기는 브라우저 기본
  }
  if (k === 'Escape' && !editing && NS.Fx?.mode()) { e.preventDefault(); return NS.Fx.setMode(null); }
  // Alt+1~9: 단축키로 저장한 글자 설정, Alt+0: 기본 글자 설정 (글을 고치는 중에도)
  if (e.altKey && !ctrl && /^Digit[0-9]$/.test(e.code) && NS.Type && isManga() && st.overlay) {
    e.preventDefault();
    const n = +e.code.slice(5);
    if (n === 0) typeCtx.apply(NS.Type.def(), true);
    else if (!NS.Type.applyPreset(n - 1, typeCtx)) api.toast(L(`Alt+${n}에 저장한 글자 설정이 없습니다. 글자 막대의 ‘＋ 단축키로 저장’으로 만드세요.`, `No style saved on Alt+${n}. Use “＋ Save as shortcut” in the text bar.`));
    return;
  }
  if (!field && ctrl && isManga() && st.overlay !== undefined) {
    const kl = k.toLowerCase();
    if (kl === 'c' && sel >= 0 && st.overlay && !getSelection().toString()) { e.preventDefault(); return copyBox(); }
    if (kl === 'v' && (tool === 'select' || tool === 'text')) { e.preventDefault(); return pasteBox(); }
    if (kl === 'x' && sel >= 0 && st.overlay && !getSelection().toString()) { e.preventDefault(); return copyBox().then(deleteBox); }
    if (e.shiftKey && /^[<>,.]$/.test(k) && (sel >= 0 || editing)) { e.preventDefault(); return NS.Type.bumpZ(typeCtx, (/[>.]/.test(k) ? 2 : -2) * (e.altKey ? 5 : 1)); }
  }
  if (!field && !ctrl && !e.altKey && sel >= 0 && st.overlay && tool === 'select' && /^Arrow/.test(k)) {
    e.preventDefault(); const m = e.shiftKey ? 10 : 1;
    return nudge(k === 'ArrowLeft' ? -m : k === 'ArrowRight' ? m : 0, k === 'ArrowUp' ? -m : k === 'ArrowDown' ? m : 0);
  }
  if (k === 'Escape' && !field && sel >= 0 && st.overlay) { e.preventDefault(); sel = -1; el.querySelectorAll('.sv-item.on').forEach(it => it.classList.remove('on')); drawBoxes(); typeBar?.render(); return; }
  if (!field && ctrl && k.toLowerCase() === 'a') { e.preventDefault(); return; }   // 단추에 초점이 있을 때 Ctrl+A가 화면 글자 전체를 고르지 않게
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
    if ((k === 'Delete' || k === 'Backspace') && sel >= 0 && st.overlay) { e.preventDefault(); return deleteBox(); }
    if (k === 'Escape' && tool !== 'select') { e.preventDefault(); return setTool('select'); }
  }
  if (k === 'Escape' && regionMode) { e.preventDefault(); regionMode = false; return layout(); }
  const rtl = !!scan()?.rtl;
  const d = k === 'PageDown' || k === ' ' ? 1 : k === 'PageUp' ? -1 : k === 'ArrowRight' ? (rtl ? -1 : 1) : k === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
  if (d) { e.preventDefault(); return step(d); }
  if (k === 'Home' || k === 'End') { e.preventDefault(); const ps = pages(); return goTo(k === 'Home' ? ps[0] : ps[ps.length - 1]); }
  if (k === '+' || k === '=' || k === '-') { e.preventDefault(); zoomAt(st.zoom * (k === '-' ? 1 / 1.2 : 1.2)); }
}

NS.Viewer = { init(){ api = NS._api(); }, show, hide, dropSrc: id => { if (srcFor === id || projId === id) { closeSrc(); projId = null; } NS._held.delete(id); }, reload: pg => { closeSrc(); projId = null; const ok = show(); if (ok && pg) goTo(pg); return ok; }, exportBundle: kind => { finishEdit(true); return NS.Draw.exportBundle(pages(), kind); }, isOpen: () => open, syncFin: () => { if (open) syncOcrBtn(); }, refreshType: () => { if (open) { drawBoxes(); typeBar?.render(); } }, _state: () => ({ page, sel, pages: pages() }) };
// 설정 창에서 ‘원본 나란히 보기’를 바꾸면 열려 있는 뷰어에 바로 반영
NS.refreshViewer = () => { compareOverride = null; if (open) { layout(true); draw(); } };
})();
