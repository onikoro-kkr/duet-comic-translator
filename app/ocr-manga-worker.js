/* =====================================================================
   Duet 추가 기능 — 만화 글자 인식 작업자 (Web Worker)
   ---------------------------------------------------------------------
   app/ocr-manga.js 가 띄운다. 화면이 멈추지 않도록 모델을 여기서 돌린다.
     · comic-text-detector : 쪽 그림에서 말풍선·글자 덩어리의 자리를 찾는다
     · manga-ocr           : 잘라 낸 덩어리 하나를 일본어 글로 읽는다
   실행은 ONNX Runtime Web (app/vendor/ort). WebGPU 가 되면 GPU 로, 안 되면 CPU 로.
   인터넷·AI·API 키를 쓰지 않는다. 모델 파일은 app/vendor/manga.
   ===================================================================== */
'use strict';
const V = new URL('vendor/', self.location.href).href;
const DET = 1024, REC = 224;            // 검출기·인식기의 입력 크기
const CONF = 0.4, NMS = 0.35;           // comic-text-detector 원본의 기본값
const MAX_TOKENS = 160;
let det = null, enc = null, dec = null, lama = null, vocab = null, ep = '', URLS = {};

// 모델 파일 주소: 프로그램이 사용자 폴더에 받아 둔 것 (없으면 개발용 app/vendor/manga)
const urlOf = file => URLS[file] || V + 'manga/' + file;
async function create(file, provider){
  return self.ort.InferenceSession.create(urlOf(file), { executionProviders: [provider], graphOptimizationLevel: 'all' });
}
function loadOrt(){
  if (self.ort) return self.ort;
  importScripts(V + 'ort/ort.webgpu.min.js');
  const ort = self.ort;
  // 여러 코어로 계산 (프로그램이 SharedArrayBuffer 를 켜 둔다). 안 되면 한 줄로
  const cores = self.navigator.hardwareConcurrency || 2;
  ort.env.wasm.wasmPaths = V + 'ort/'; ort.env.wasm.numThreads = typeof SharedArrayBuffer === 'function' ? Math.max(1, Math.min(8, cores - 1)) : 1; ort.env.logLevel = 'error';
  return ort;
}
// need: { ocr: 글자 읽기 모델까지, erase: 지우기 모델까지 }. 검출기는 늘 쓴다
async function init(need = { ocr: true }, urls){
  if (urls) URLS = urls;
  if (need.ocr && !vocab) {
    let txt; try { txt = await (await fetch(urlOf('manga-ocr-vocab.txt'))).text(); } catch { txt = ''; }
    if (!txt) throw new Error('MODELS_MISSING');
    vocab = txt.split(/\r?\n/);
  }
  loadOrt();
  const want = [['det', 'comic-text-detector.onnx', true], ['enc', 'manga-ocr-encoder.onnx', need.ocr], ['dec', 'manga-ocr-decoder.onnx', need.ocr], ['lama', 'lama-manga.onnx', need.erase]];
  const S = { det, enc, dec, lama };
  let gpu = false;
  if (!ep) try { gpu = !!(self.navigator.gpu && await self.navigator.gpu.requestAdapter()); } catch {}
  let last = null;
  for (const p of ep ? [ep] : gpu ? ['webgpu', 'wasm'] : ['wasm']) {
    const made = [];
    try {
      for (const [k, file, on] of want) if (on && !S[k]) { S[k] = await create(file, p); made.push(k); }
      ({ det, enc, dec, lama } = S); ep = p; return { ep };
    } catch (e) {
      last = e;
      for (const k of made) { try { await S[k]?.release(); } catch {} S[k] = null; }
    }
  }
  throw new Error(/fetch|load|not found|ERR_FILE|404|no such file/i.test(String(last)) ? 'MODELS_MISSING' : String(last?.message || last));
}

// 쪽 그림 → 글자 덩어리 상자들 (쪽 그림의 픽셀 좌표)
async function detect(bm, wantMask, rtl, grow = 5){
  const ort = self.ort, N = DET;
  const sc = Math.min(N / bm.width, N / bm.height), w = Math.round(bm.width * sc), h = Math.round(bm.height * sc);
  const c = new OffscreenCanvas(N, N), x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = '#000'; x.fillRect(0, 0, N, N); x.imageSmoothingQuality = 'high'; x.drawImage(bm, 0, 0, w, h);
  const px = x.getImageData(0, 0, N, N).data, n = N * N, f = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) { f[i] = px[i * 4] / 255; f[n + i] = px[i * 4 + 1] / 255; f[2 * n + i] = px[i * 4 + 2] / 255; }
  const out = await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', f, [1, 3, N, N]) });
  const blk = out.blk || out[det.outputNames[0]], d = blk.data, cnt = blk.dims[1], dim = blk.dims[2];
  const boxes = [];
  for (let i = 0; i < cnt; i++) {
    const o = i * dim; if (d[o + 4] < CONF) continue;
    let cls = 0, cs = 0; for (let j = 5; j < dim; j++) if (d[o + j] > cs) { cs = d[o + j]; cls = j - 5; }
    const conf = d[o + 4] * cs; if (conf < CONF) continue;
    boxes.push({ x0: (d[o] - d[o + 2] / 2) / sc, y0: (d[o + 1] - d[o + 3] / 2) / sc, x1: (d[o] + d[o + 2] / 2) / sc, y1: (d[o + 1] + d[o + 3] / 2) / sc, conf, cls });
  }
  const mask = wantMask ? dilate((out.seg || out[det.outputNames[1]]).data, N, grow) : null;
  for (const s of Object.values(out)) { try { s.dispose?.(); } catch {} }
  boxes.sort((a, b) => b.conf - a.conf);
  const area = b => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
  const inter = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const keep = [];
  for (const b of boxes) if (!keep.some(k => { const i = inter(k, b); return i / (area(k) + area(b) - i) > NMS || i > area(b) * 0.8; })) keep.push(b);
  const blocks = keep.map(b => ({ ...b, x0: Math.max(0, b.x0), y0: Math.max(0, b.y0), x1: Math.min(bm.width, b.x1), y1: Math.min(bm.height, b.y1) })).filter(b => b.x1 - b.x0 >= 6 && b.y1 - b.y0 >= 6);
  const panels = findPanels(px, N, w, h, rtl).map(p => p.map(v => v / sc));
  return { blocks, mask, sc, panels };
}

// 칸 나누기: 쪽 그림을 ‘빈 띠’(칸 사이의 흰 여백)로 잘라 간다. 가로 띠가 있으면 위 → 아래 단으로,
// 없으면 세로 띠로 읽는 방향대로 나눈다. 돌려주는 칸의 순서가 곧 읽는 순서다. (여백 없이 붙은 칸은 나누지 못한다)
function findPanels(px, N, w, h, rtl){
  const W1 = w + 1, I = new Uint32Array(W1 * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { const o = (y * N + x) * 4; if (px[o] * 0.299 + px[o + 1] * 0.587 + px[o + 2] * 0.114 < 200) row++; I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + row; } }
  const ink = (x0, y0, x1, y1) => I[y1 * W1 + x1] - I[y0 * W1 + x1] - I[y1 * W1 + x0] + I[y0 * W1 + x0];
  const GAP = 5, out = [];
  const parts = (len, blank) => {
    const list = []; let s = 0, i = 0;
    while (i < len) { if (!blank(i)) { i++; continue; } let j = i; while (j < len && blank(j)) j++; if (j - i >= GAP && i > s && j < len) { list.push([s, i]); s = j; } i = j; }
    list.push([s, len]); return list;
  };
  const cut = (x0, y0, x1, y1, depth) => {
    const tolX = () => Math.max(1, Math.round((x1 - x0) * 0.0025)), tolY = () => Math.max(1, Math.round((y1 - y0) * 0.0025));
    while (y1 - y0 > 8 && ink(x0, y0, x1, y0 + 1) <= tolX()) y0++;
    while (y1 - y0 > 8 && ink(x0, y1 - 1, x1, y1) <= tolX()) y1--;
    while (x1 - x0 > 8 && ink(x0, y0, x0 + 1, y1) <= tolY()) x0++;
    while (x1 - x0 > 8 && ink(x1 - 1, y0, x1, y1) <= tolY()) x1--;
    if (x1 - x0 <= 8 || y1 - y0 <= 8) return;
    if (depth < 6) {
      const rows = parts(y1 - y0, i => ink(x0, y0 + i, x1, y0 + i + 1) <= tolX());
      if (rows.length > 1) return rows.forEach(([a, b]) => cut(x0, y0 + a, x1, y0 + b, depth + 1));
      const cols = parts(x1 - x0, i => ink(x0 + i, y0, x0 + i + 1, y1) <= tolY());
      if (cols.length > 1) return (rtl ? cols.reverse() : cols).forEach(([a, b]) => cut(x0 + a, y0, x0 + b, y1, depth + 1));
    }
    out.push([x0, y0, x1, y1]);
  };
  cut(0, 0, w, h, 0);
  return out;
}

// 검출기의 글자 영역 지도(seg)를 조금 부풀린 0/1 지도로 만든다 (획 끝·문장부호가 잘리지 않게)
function dilate(seg, N, r){
  const a = new Uint8Array(N * N), b = new Uint8Array(N * N), run = new Int32Array(N + 1);
  for (let i = 0; i < a.length; i++) a[i] = seg[i] > 0.3 ? 1 : 0;
  for (let y = 0; y < N; y++) {                                  // 가로로
    const o = y * N; for (let x = 0; x < N; x++) run[x + 1] = run[x] + a[o + x];
    for (let x = 0; x < N; x++) b[o + x] = run[Math.min(N, x + r + 1)] - run[Math.max(0, x - r)] > 0 ? 1 : 0;
  }
  for (let x = 0; x < N; x++) {                                  // 세로로
    for (let y = 0; y < N; y++) run[y + 1] = run[y] + b[y * N + x];
    for (let y = 0; y < N; y++) a[y * N + x] = run[Math.min(N, y + r + 1)] - run[Math.max(0, y - r)] > 0 ? 1 : 0;
  }
  return a;
}
// 덩어리 하나를 일반 글자 인식 엔진(Tesseract)이 읽기 좋게 잘라 낸다:
// 글자 영역 밖(말풍선 테두리·그림·망점)은 하얗게 지우고, 작은 글씨는 키우고, 흰 여백을 두른다
function cleanCrop(bm, b, mask, sc){
  const N = DET, pad = Math.round(Math.max(4, (b.y1 - b.y0) * 0.05));
  const sx = Math.max(0, Math.floor(b.x0 - pad)), sy = Math.max(0, Math.floor(b.y0 - pad));
  const sw = Math.min(bm.width, Math.ceil(b.x1 + pad)) - sx, sh = Math.min(bm.height, Math.ceil(b.y1 + pad)) - sy;
  const k = Math.min(3, Math.max(1, 900 / Math.max(sw, sh))), m = 16, W = Math.round(sw * k), H = Math.round(sh * k);
  const c = new OffscreenCanvas(W + m * 2, H + m * 2), x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.imageSmoothingQuality = 'high'; x.drawImage(bm, sx, sy, sw, sh, m, m, W, H);
  const img = x.getImageData(m, m, W, H), d = img.data; let ink = 0;
  for (let py = 0; py < H; py++) {
    const my = Math.min(N - 1, ((sy + py / k) * sc) | 0) * N;
    for (let px = 0; px < W; px++) {
      const o = (py * W + px) * 4;
      if (mask[my + Math.min(N - 1, ((sx + px / k) * sc) | 0)]) { if (d[o] + d[o + 1] + d[o + 2] < 384) ink++; }
      else d[o] = d[o + 1] = d[o + 2] = 255;
    }
  }
  x.putImageData(img, m, m);
  return { crop: c.transferToImageBitmap(), ink: ink / (W * H) };
}

// 덩어리 하나 → 일본어 글 (manga-ocr: 세로·가로, 여러 줄, 후리가나가 붙은 글자를 그대로 넣는다)
async function read(bm, b){
  const ort = self.ort, S = REC;
  const pad = Math.max(2, Math.round(Math.min(b.x1 - b.x0, b.y1 - b.y0) * 0.04));
  const sx = Math.max(0, b.x0 - pad), sy = Math.max(0, b.y0 - pad), sw = Math.min(bm.width, b.x1 + pad) - sx, sh = Math.min(bm.height, b.y1 + pad) - sy;
  const c = new OffscreenCanvas(S, S), x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high'; x.drawImage(bm, sx, sy, sw, sh, 0, 0, S, S);
  const p = x.getImageData(0, 0, S, S).data, n = S * S, g = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) { const v = (0.299 * p[i * 4] + 0.587 * p[i * 4 + 1] + 0.114 * p[i * 4 + 2]) / 127.5 - 1; g[i] = g[n + i] = g[2 * n + i] = v; }
  const e = await enc.run({ [enc.inputNames[0]]: new ort.Tensor('float32', g, [1, 3, S, S]) });
  const hs = e[enc.outputNames[0]];
  const ids = [2]; let logp = 0;                 // 2 = [CLS], 3 = [SEP]
  while (ids.length <= MAX_TOKENS) {
    const o = await dec.run({ input_ids: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]), encoder_hidden_states: hs });
    const lg = o[dec.outputNames[0]], Vn = lg.dims[2], off = (ids.length - 1) * Vn, data = lg.data;
    let best = 0, bv = -Infinity; for (let j = 0; j < Vn; j++) { const v = data[off + j]; if (v > bv) { bv = v; best = j; } }
    let sum = 0; for (let j = 0; j < Vn; j++) sum += Math.exp(data[off + j] - bv);
    try { lg.dispose?.(); } catch {}
    if (best === 3) break;
    logp += -Math.log(sum); ids.push(best);
  }
  try { hs.dispose?.(); } catch {}
  let text = ids.slice(1).filter(i => i > 4).map(i => vocab[i] || '').join('').replace(/\s+/g, '');
  text = text.replace(/[・.．]{2,}/g, m => '…'.repeat(Math.max(1, Math.round(m.length / 3)))).replace(/!/g, '！').replace(/\?/g, '？');
  return { text, conf: ids.length > 1 ? Math.exp(logp / (ids.length - 1)) : 0 };
}

// ---------- 글자 지우기 ----------
// boxes: 지울 글자 덩어리들 (쪽 그림의 픽셀 좌표 [x0, y0, x1, y1]). 검출기의 글자 지도 가운데 이 상자 안의 것만 지운다.
// 덩어리 둘레가 한 가지 색(흰 말풍선 등)이면 그 색으로 바로 채우고, 그림 위의 글자만 지우기 모델(LaMa)로 메운다.
const LAMA = 512;
// 고르지 않은 바탕을 AI 없이 빠르게 메우기: 둘레 색을 안쪽으로 번지게 (push-pull, 몇 ms)
function pushPull(d, M, W, x0, y0, x1, y1){
  let w = x1 - x0, h = y1 - y0;
  const lv = [];
  let c = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y0 + y) * W + x0 + x, o = i * 4, k = (y * w + x) * 4; if (!M[i]) { c[k] = d[o]; c[k + 1] = d[o + 1]; c[k + 2] = d[o + 2]; c[k + 3] = 1; } }
  lv.push({ c, w, h });
  while (w > 1 || h > 1) {
    const nw = Math.max(1, (w + 1) >> 1), nh = Math.max(1, (h + 1) >> 1), n = new Float32Array(nw * nh * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const a = (y * w + x) * 4, wt = c[a + 3]; if (!wt) continue; const b = ((y >> 1) * nw + (x >> 1)) * 4; n[b] += c[a] * wt; n[b + 1] += c[a + 1] * wt; n[b + 2] += c[a + 2] * wt; n[b + 3] += wt; }
    for (let i = 0; i < n.length; i += 4) if (n[i + 3]) { n[i] /= n[i + 3]; n[i + 1] /= n[i + 3]; n[i + 2] /= n[i + 3]; n[i + 3] = Math.min(1, n[i + 3]); }
    c = n; w = nw; h = nh; lv.push({ c, w, h });
  }
  for (let l = lv.length - 2; l >= 0; l--) {
    const { c: f, w: fw, h: fh } = lv[l], { c: p, w: pw, h: ph } = lv[l + 1];
    for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
      const a = (y * fw + x) * 4, wt = f[a + 3]; if (wt >= 1) continue;
      const gx = Math.min(pw - 1, Math.max(0, (x - 0.5) / 2)), gy = Math.min(ph - 1, Math.max(0, (y - 0.5) / 2));
      const ix = Math.floor(gx), iy = Math.floor(gy), jx = Math.min(pw - 1, ix + 1), jy = Math.min(ph - 1, iy + 1), fx = gx - ix, fy = gy - iy;
      for (let ch = 0; ch < 3; ch++) {
        const v = (p[(iy * pw + ix) * 4 + ch] * (1 - fx) + p[(iy * pw + jx) * 4 + ch] * fx) * (1 - fy) + (p[(jy * pw + ix) * 4 + ch] * (1 - fx) + p[(jy * pw + jx) * 4 + ch] * fx) * fy;
        f[a + ch] = f[a + ch] * wt + v * (1 - wt);
      }
      f[a + 3] = 1;
    }
  }
  const f = lv[0].c;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * W + x; if (M[i]) { const o = i * 4, k = ((y - y0) * (x1 - x0) + x - x0) * 4; d[o] = f[k]; d[o + 1] = f[k + 1]; d[o + 2] = f[k + 2]; } }
}
// 글자 자리를 r 픽셀 넓힌다 (글자 가장자리의 흐린 테두리까지 지우도록)
function grow(M, W, x0, y0, x1, y1, r){
  if (r < 1) return;
  const w = x1 - x0, h = y1 - y0, t = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) { let last = -1e9; const row = (y0 + y) * W + x0;
    for (let x = 0; x < w; x++) { if (M[row + x]) last = x; if (x - last <= r) t[y * w + x] = 1; }
    last = 1e9; for (let x = w - 1; x >= 0; x--) { if (M[row + x]) last = x; if (last - x <= r) t[y * w + x] = 1; } }
  for (let x = 0; x < w; x++) { let last = -1e9;
    for (let y = 0; y < h; y++) { if (t[y * w + x]) last = y; if (y - last <= r) M[(y0 + y) * W + x0 + x] = 1; }
    last = 1e9; for (let y = h - 1; y >= 0; y--) { if (t[y * w + x]) last = y; if (last - y <= r) M[(y0 + y) * W + x0 + x] = 1; } }
}
// useAi: 그림 위 글자를 지우기 모델(LaMa)로 되살려 메운다. 끄면 글자만 빠르게 지운다 (둘레 색으로)
// 쪽마다 검출기의 글자 지도를 기억해 둔다 (같은 쪽을 다시 지울 때 — AI 채우기 켜기·상자 고치기 — 검출기를 다시 돌리지 않는다)
const masks = new Map();
async function maskOf(bm, mk){
  const hit = mk && masks.get(mk); if (hit) { masks.delete(mk); masks.set(mk, hit); return hit; }
  const { mask, sc } = await detect(bm, true, false, 3), v = { mask, sc };
  if (mk) { masks.set(mk, v); while (masks.size > 12) masks.delete(masks.keys().next().value); }
  return v;
}
async function erase(bm, boxes, useAi, mk){
  const t0 = Date.now(), W = bm.width, H = bm.height, gr = Math.max(1, Math.round(Math.max(W, H) / 900));
  const { mask: seg, sc } = await maskOf(bm, mk);
  const pc = new OffscreenCanvas(W, H), px = pc.getContext('2d', { willReadFrequently: true });
  px.drawImage(bm, 0, 0);
  const img = px.getImageData(0, 0, W, H), d = img.data, N = DET;
  const M = new Uint8Array(W * H);
  const lum = o => d[o] * 0.299 + d[o + 1] * 0.587 + d[o + 2] * 0.114;
  let flat = 0, ai = 0, rough = 0;
  for (const bx of boxes) {
    const bw = bx[2] - bx[0], bh = bx[3] - bx[1], g = Math.round(Math.max(bw, bh) * 0.03) + 2;
    const x0 = Math.max(0, Math.floor(bx[0] - g)), y0 = Math.max(0, Math.floor(bx[1] - g)), x1 = Math.min(W, Math.ceil(bx[2] + g)), y1 = Math.min(H, Math.ceil(bx[3] + g));
    if (x1 - x0 < 4 || y1 - y0 < 4) continue;
    // 1) 이 상자 안의 글자 자리
    let n = 0;
    for (let y = y0; y < y1; y++) { const my = Math.min(N - 1, (y * sc) | 0) * N; for (let x = x0; x < x1; x++) if (seg[my + Math.min(N - 1, (x * sc) | 0)]) { M[y * W + x] = 1; n++; } }
    if (n < (x1 - x0) * (y1 - y0) * 0.01) {        // 검출기가 놓친 덩어리: 상자 안에서 바탕과 다른(진한) 획을 글자로 본다
      const hist = new Uint32Array(256); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) hist[lum((y * W + x) * 4) | 0]++;
      let acc = 0, half = (x1 - x0) * (y1 - y0) / 2, bg = 255; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= half) { bg = v; break; } }
      const r = Math.max(2, Math.round(Math.min(bw, bh) * 0.02));
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (Math.abs(lum((y * W + x) * 4) - bg) > 60)
        for (let yy = Math.max(y0, y - r); yy < Math.min(y1, y + r + 1); yy++) for (let xx = Math.max(x0, x - r); xx < Math.min(x1, x + r + 1); xx++) M[yy * W + xx] = 1;
    }
    grow(M, W, x0, y0, x1, y1, gr);
    // 2) 글자 자리 바로 바깥 띠의 색이 고른지
    const ring = Math.max(3, Math.round(Math.min(bw, bh) * 0.04));
    let cnt = 0, s0 = 0, s1 = 0, s2 = 0, sl = 0, sll = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * W + x; if (M[i]) continue;
      let near = false;
      for (let k = 1; k <= ring && !near; k++) near = (x - k >= x0 && M[i - k]) || (x + k < x1 && M[i + k]) || (y - k >= y0 && M[i - k * W]) || (y + k < y1 && M[i + k * W]);
      if (!near) continue;
      const o = i * 4, l = lum(o); cnt++; s0 += d[o]; s1 += d[o + 1]; s2 += d[o + 2]; sl += l; sll += l * l;
    }
    if (!cnt) continue;
    const sd = Math.sqrt(Math.max(0, sll / cnt - (sl / cnt) ** 2));
    if (sd >= 9 && !(useAi && lama)) { rough++; pushPull(d, M, W, x0, y0, x1, y1); continue; }   // 그림 위 글자: 빠르게 둘레 색으로 (AI 채우기는 따로)
    if (sd < 9) {
      // 고른 바탕: 둘레의 평균 색으로 채운다
      const c0 = s0 / cnt, c1 = s1 / cnt, c2 = s2 / cnt;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * W + x; if (M[i]) { const o = i * 4; d[o] = c0; d[o + 1] = c1; d[o + 2] = c2; } }
      flat++; continue;
    }
    // 3) 그림 위의 글자: 둘레를 넉넉히 넣은 정사각형을 512 로 줄여 LaMa 에 넣고, 글자 자리만 바꿔 넣는다
    ai++;
    let S = Math.round(Math.max(x1 - x0, y1 - y0) * 1.6 + 32); S = Math.min(S, Math.max(W, H));
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const sx = Math.round(Math.min(Math.max(0, cx - S / 2), Math.max(0, W - S))), sy = Math.round(Math.min(Math.max(0, cy - S / 2), Math.max(0, H - S)));
    const sw = Math.min(S, W - sx), sh = Math.min(S, H - sy);
    px.putImageData(img, 0, 0, sx, sy, sw, sh);
    const c = new OffscreenCanvas(LAMA, LAMA), cx2 = c.getContext('2d', { willReadFrequently: true });
    cx2.imageSmoothingQuality = 'high'; cx2.drawImage(pc, sx, sy, sw, sh, 0, 0, LAMA, LAMA);
    const p = cx2.getImageData(0, 0, LAMA, LAMA).data, nn = LAMA * LAMA, f = new Float32Array(3 * nn), m = new Float32Array(nn);
    for (let i = 0; i < nn; i++) {
      f[i] = p[i * 4] / 255; f[nn + i] = p[i * 4 + 1] / 255; f[2 * nn + i] = p[i * 4 + 2] / 255;
      const X = sx + ((i % LAMA) + 0.5) * sw / LAMA, Y = sy + (((i / LAMA) | 0) + 0.5) * sh / LAMA;
      m[i] = M[(Y | 0) * W + (X | 0)] ? 1 : 0;
    }
    const ort = self.ort;
    const out = await lama.run({ [lama.inputNames[0]]: new ort.Tensor('float32', f, [1, 3, LAMA, LAMA]), [lama.inputNames[1]]: new ort.Tensor('float32', m, [1, 1, LAMA, LAMA]) });
    const o = out[lama.outputNames[0]].data, k255 = o.length && Math.max(o[0], o[nn], o[nn * 2]) > 2 ? 1 : 255;
    const oi = cx2.createImageData(LAMA, LAMA);
    for (let i = 0; i < nn; i++) { oi.data[i * 4] = o[i] * k255; oi.data[i * 4 + 1] = o[nn + i] * k255; oi.data[i * 4 + 2] = o[2 * nn + i] * k255; oi.data[i * 4 + 3] = 255; }
    for (const t of Object.values(out)) { try { t.dispose?.(); } catch {} }
    cx2.putImageData(oi, 0, 0);
    const back = new OffscreenCanvas(sw, sh), bx2 = back.getContext('2d', { willReadFrequently: true });
    bx2.imageSmoothingQuality = 'high'; bx2.drawImage(c, 0, 0, LAMA, LAMA, 0, 0, sw, sh);
    const r = bx2.getImageData(0, 0, sw, sh).data;
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) { const i = (sy + y) * W + sx + x; if (M[i]) { const a = i * 4, b = (y * sw + x) * 4; d[a] = r[b]; d[a + 1] = r[b + 1]; d[a + 2] = r[b + 2]; } }
  }
  px.putImageData(img, 0, 0);
  return { bitmap: pc.transferToImageBitmap(), flat, ai, rough, ms: Date.now() - t0 };
}

// ---------- AI 지우개: 붓으로 칠한 곳(mask)을 둘레 그림으로 메운다 ----------
// bm: 칠한 곳 둘레를 넉넉히 넣어 잘라 낸 그림, mk: 같은 크기의 칠한 자리(알파). 칠한 자리만 바꾼 그림을 돌려준다
async function fill(bm, mk){
  if (!lama) throw new Error('erase model not loaded');
  const W = bm.width, H = bm.height, t0 = Date.now();
  const c = new OffscreenCanvas(LAMA, LAMA), x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high'; x.drawImage(bm, 0, 0, LAMA, LAMA);
  const p = x.getImageData(0, 0, LAMA, LAMA).data;
  const mc = new OffscreenCanvas(LAMA, LAMA), mx = mc.getContext('2d', { willReadFrequently: true });
  mx.drawImage(mk, 0, 0, LAMA, LAMA);
  const q = mx.getImageData(0, 0, LAMA, LAMA).data, nn = LAMA * LAMA, f = new Float32Array(3 * nn), m = new Float32Array(nn);
  for (let i = 0; i < nn; i++) { f[i] = p[i * 4] / 255; f[nn + i] = p[i * 4 + 1] / 255; f[2 * nn + i] = p[i * 4 + 2] / 255; m[i] = q[i * 4 + 3] > 20 ? 1 : 0; }
  const ort = self.ort;
  const out = await lama.run({ [lama.inputNames[0]]: new ort.Tensor('float32', f, [1, 3, LAMA, LAMA]), [lama.inputNames[1]]: new ort.Tensor('float32', m, [1, 1, LAMA, LAMA]) });
  const o = out[lama.outputNames[0]].data, k255 = o.length && Math.max(o[0], o[nn], o[nn * 2]) > 2 ? 1 : 255;
  const oi = x.createImageData(LAMA, LAMA);
  for (let i = 0; i < nn; i++) { oi.data[i * 4] = o[i] * k255; oi.data[i * 4 + 1] = o[nn + i] * k255; oi.data[i * 4 + 2] = o[2 * nn + i] * k255; oi.data[i * 4 + 3] = 255; }
  for (const t of Object.values(out)) { try { t.dispose?.(); } catch {} }
  x.putImageData(oi, 0, 0);
  const back = new OffscreenCanvas(W, H), b = back.getContext('2d');
  b.imageSmoothingQuality = 'high'; b.drawImage(c, 0, 0, W, H);
  return { bitmap: back.transferToImageBitmap(), ms: Date.now() - t0 };
}

self.onmessage = async ev => {
  const { id, op, bitmap, wantText, rtl, need, urls, boxes, mask, ai, mk } = ev.data;
  try {
    if (op === 'fill') {
      const r = await fill(bitmap, mask);
      bitmap.close?.(); mask.close?.();
      return self.postMessage({ id, ok: true, result: { ...r, ep } }, [r.bitmap]);
    }
    if (op === 'init') return self.postMessage({ id, ok: true, result: await init(need, urls) });
    if (op === 'read') {
      const r = await read(bitmap, { x0: 0, y0: 0, x1: bitmap.width, y1: bitmap.height });
      bitmap.close?.();
      return self.postMessage({ id, ok: true, result: { ...r, ep } });
    }
    if (op === 'erase') {
      const r = await erase(bitmap, boxes, !!ai, mk);
      bitmap.close?.();
      return self.postMessage({ id, ok: true, result: { ...r, ep } }, [r.bitmap]);
    }
    if (op === 'page') {
      const { blocks, mask, sc, panels } = await detect(bitmap, !wantText, !!rtl);
      const transfer = [];
      if (wantText) for (const b of blocks) Object.assign(b, await read(bitmap, b));
      else for (const b of blocks) { Object.assign(b, cleanCrop(bitmap, b, mask, sc)); transfer.push(b.crop); }
      bitmap.close?.();
      return self.postMessage({ id, ok: true, result: { blocks, panels, ep } }, transfer);
    }
    throw new Error('unknown op');
  } catch (e) { try { bitmap?.close?.(); } catch {} self.postMessage({ id, ok: false, error: String(e?.message || e) }); }
};
