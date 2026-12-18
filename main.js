// Duet 만화 번역 (Duet Comic Translator) — Electron 메인 프로세스 (Duet 소설 번역에서 갈라져 나온 별도 프로그램)
const { app, BrowserWindow, ipcMain, dialog, net, shell, Menu, safeStorage, clipboard } = require('electron');
// 외부 접속 차단: 업데이트 확인, 모델 받기, 사용자가 시킨 AI 번역 요청 말고는 인터넷에 나가지 않는다 (netguard.js)
const guard = require('./netguard')({ extra: ['huggingface.co', '*.huggingface.co', '*.hf.co'] });
const path = require('path');
const fs = require('fs/promises');

// 만화 인식·지우기 모델이 CPU 코어 여러 개로 계산하도록 (ONNX Runtime 의 다중 스레드)
app.commandLine.appendSwitch('enable-features', 'SharedArrayBuffer');

let win = null;
let pendingOpen = null; // 더블클릭으로 연 .duet 파일 경로
let canClose = false;   // true면 저장 확인 없이 창을 닫는다 (렌더러가 저장을 마친 뒤)
const controllers = new Map();

const fileArg = argv => argv.slice(1).find(a => /\.(duet|pdf|jpe?g|png|webp|bmp|gif|avif)$/i.test(a) && !a.startsWith('--'));

if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on('second-instance', (_e, argv) => {
    const f = fileArg(argv);
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); if (f) win.webContents.send('open-path', f); }
  });
}

function createWindow(){
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 900, minHeight: 600,
    backgroundColor: '#f3f1f8', title: 'Duet 만화 번역', show: false,
    icon: path.join(__dirname, 'build', 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  // 외부 링크는 기본 브라우저로
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  // 닫기 전에 저장 여부 확인 (렌더러가 응답)
  // 화면이 답하지 않으면(저장이 멈춤·화면이 바쁨) 6초 뒤 그냥 끈다. X를 한 번 더 눌러도 바로 끈다.
  // 단, 화면이 ‘번역 중인데 끌까요?’를 묻고 있는 동안(closeHeld)은 기다린다.
  let closeAsk = 0, closeHeld = false, closeTimer = null;
  const forceClose = () => { clearTimeout(closeTimer); if (win && !win.isDestroyed()) { canClose = true; win.destroy(); } };
  win.on('close', e => {
    if (canClose) return;
    e.preventDefault();
    if (closeHeld) return;                             // ‘끌까요?’ 창이 떠 있다
    if (closeAsk) return forceClose();
    closeAsk = Date.now(); closeHeld = false;
    try { win.webContents.send('request-close'); } catch { return forceClose(); }
    clearTimeout(closeTimer); closeTimer = setTimeout(() => { if (!closeHeld) forceClose(); }, 6000);
  });
  win.on('closed', () => { clearTimeout(closeTimer); app.quit(); });
  win.webContents.on('render-process-gone', () => forceClose());
  ipcMain.removeHandler('confirm-close');
  ipcMain.handle('confirm-close', () => { canClose = true; clearTimeout(closeTimer); win.close(); });
  ipcMain.removeHandler('close-hold');
  ipcMain.handle('close-hold', (_e, on) => { closeHeld = !!on; if (!on) { closeAsk = 0; clearTimeout(closeTimer); } });
  // 개발자 도구: Ctrl+Shift+I
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.control && input.shift && input.key.toLowerCase() === 'i') win.webContents.toggleDevTools();
  });
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  pendingOpen = fileArg(process.argv);
  createWindow();
  setupUpdater();
});

// ---- 설치된 글꼴 목록 (렌더러의 queryLocalFonts 를 못 쓸 때) ----
// 레지스트리 + 글꼴 폴더 + 클립 스튜디오·Adobe 글꼴 폴더를 훑어서 글꼴 파일의 실제 이름을 읽는다
let fontJob = null;
ipcMain.handle('list-fonts', () => fontJob ||= (async () => {
  if (process.platform !== 'win32') return [];
  const { execFile } = require('child_process');
  const q = key => new Promise(res => execFile('reg', ['query', key], { windowsHide: true, maxBuffer: 8 << 20 }, (_e, out) => res(String(out || ''))));
  const win = process.env.WINDIR || 'C:\\Windows', la = process.env.LOCALAPPDATA || '', ad = process.env.APPDATA || '', home = app.getPath('home');
  const sysDir = path.join(win, 'Fonts'), files = [];
  for (const [key, base] of [['HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts', sysDir], ['HKCU\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts', path.join(la, 'Microsoft', 'Windows', 'Fonts')]])
    for (const line of (await q(key)).split(/\r?\n/)) { const m = /\sREG_SZ\s+(.+?)\s*$/.exec(line); if (m) files.push(path.isAbsolute(m[1]) ? m[1] : path.join(base, m[1])); }
  const pf = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean);
  const dirs = [
    { dir: sysDir, depth: 0, sys: true },
    { dir: path.join(la, 'Microsoft', 'Windows', 'Fonts'), depth: 0, sys: true },
    ...[path.join(ad, 'CELSYSUserData'), path.join(ad, 'CELSYS'), path.join(home, 'Documents', 'CELSYS'), ...pf.map(p => path.join(p, 'CELSYS'))].map(dir => ({ dir, depth: 9, sys: false })),
    { dir: path.join(ad, 'Adobe', 'CoreSync', 'plugins', 'livetype'), depth: 4, sys: false, any: true },
  ];
  const cf = path.join(app.getPath('userData'), 'font-cache.json');
  let cache = {}; try { cache = JSON.parse(await fs.readFile(cf, 'utf8')); } catch {}
  const r = await require('./fontscan').scan(dirs, files, cache);
  fs.writeFile(cf, JSON.stringify(r.cache)).catch(() => {});
  return r.fonts.map(f => ({ family: f.family, sys: f.sys, url: pathToFileURL(f.file).href }));
})().finally(() => setTimeout(() => { fontJob = null; }, 60000)));

// ---- 자동 업데이트 (GitHub Releases): update.js — 세 프로그램 공통 ----
const RELEASES_URL = 'https://github.com/onikoro-kkr/duet-comic-translator/releases/latest';
function setupUpdater(){
  require('./update')({ releasesUrl: RELEASES_URL, getWin: () => win, beforeInstall: () => { canClose = true; }, theme: { accent: '#d6338a' } });
}
app.on('window-all-closed', () => app.quit());

// ---- 만화 모델 (처음 쓸 때 프로그램 안에서 한 번 받는다) ----
// 사용자 폴더(%APPDATA%\Duet Comic Translator\models)에 받는다. 개발할 때는 app/vendor/manga 에 있으면 그것을 쓴다.
// 받다가 끊겨도 다음에 이어 받고, 크기와 SHA-256 이 맞을 때만 쓴다.
const MODELS = require('./models.js');
const { pathToFileURL } = require('url');
const crypto = require('crypto');
const modelDir = () => path.join(app.getPath('userData'), 'models');
const devDir = path.join(__dirname, 'app', 'vendor', 'manga');
const sizeOf = p => { try { return fss.statSync(p).size; } catch { return -1; } };
function modelFile(f){
  for (const d of [devDir, modelDir()]) { const p = path.join(d, f.as); if (sizeOf(p) === f.size) return p; }
  return null;
}
function modelStatus(){
  const groups = {};
  for (const f of MODELS.FILES) {
    const g = groups[f.group] ||= { ready: true, size: 0, have: 0, urls: {} };
    const p = modelFile(f);
    g.size += f.size;
    if (p) { g.have += f.size; g.urls[f.as] = pathToFileURL(p).href; }
    else { g.ready = false; g.have += Math.max(0, sizeOf(path.join(modelDir(), f.as + '.part'))); }
  }
  return groups;
}
ipcMain.handle('models-status', () => modelStatus());
let modelJob = null;
const hashFile = p => new Promise((res, rej) => { const h = crypto.createHash('sha256'); fss.createReadStream(p).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej); });
ipcMain.handle('models-download', async (e, groups) => {
  if (modelJob) return { error: 'busy' };
  const files = MODELS.FILES.filter(f => groups.includes(f.group) && !modelFile(f));
  const total = files.reduce((n, f) => n + f.size, 0);
  const ac = new AbortController(); modelJob = ac;
  const send = info => { if (!e.sender.isDestroyed()) e.sender.send('models-progress', info); };
  let done = 0;
  try {
    await fs.mkdir(modelDir(), { recursive: true });
    for (const f of files) {
      const dst = path.join(modelDir(), f.as), part = dst + '.part';
      let have = Math.max(0, sizeOf(part));
      if (have > f.size) { await fs.rm(part, { force: true }); have = 0; }
      if (have < f.size) {
        const res = await net.fetch(MODELS.urlOf(f), { headers: have ? { Range: `bytes=${have}-` } : {}, signal: ac.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        if (have && res.status !== 206) { have = 0; await fs.rm(part, { force: true }); }
        const out = fss.createWriteStream(part, { flags: have ? 'a' : 'w' });
        try {
          const rd = res.body.getReader(); let last = 0;
          for (;;) {
            const { done: end, value } = await rd.read(); if (end) break;
            if (!out.write(Buffer.from(value))) await new Promise(r => out.once('drain', r));
            have += value.length;
            const now = Date.now(); if (now - last > 250) { last = now; send({ state: 'downloading', file: f.as, got: done + have, total }); }
          }
        } finally { await new Promise(r => out.end(r)); }
      }
      if (sizeOf(part) !== f.size) throw new Error(`${f.as}: 크기가 다릅니다. 다시 받기를 누르면 이어 받습니다.`);
      send({ state: 'verifying', file: f.as, got: done + f.size, total });
      if (f.sha && await hashFile(part) !== f.sha) { await fs.rm(part, { force: true }); throw new Error(`${f.as}: 파일이 손상되었습니다. 다시 받아 주세요.`); }
      await fs.rename(part, dst);
      done += f.size;
    }
    send({ state: 'done', got: total, total });
    return { ok: true, status: modelStatus() };
  } catch (err) {
    const msg = ac.signal.aborted ? 'cancelled' : String(err?.message || err);
    send({ state: 'error', message: msg });
    return { error: msg };
  } finally { modelJob = null; }
});
ipcMain.handle('models-cancel', () => { modelJob?.abort(); return true; });
ipcMain.handle('models-folder', () => shell.openPath(modelDir()));


// ---- 파일 ----
// 대화상자 문구: 렌더러가 화면 언어에 맞춰 보내 준다 (기본값은 한국어)
const L = { duet: 'Duet 번역 프로젝트', open: '스캔 PDF · 그림 · Duet 프로젝트', all: '모든 파일', txt: '텍스트 파일', epub: 'EPUB 전자책', chooseDir: '번역 기록을 저장할 폴더 선택', png: 'PNG 그림', exportDir: '쪽 그림을 저장할 폴더 선택', badUrl: '허용되지 않는 주소입니다.' };
ipcMain.on('set-labels', (_e, labels) => { for (const k of Object.keys(L)) if (typeof labels?.[k] === 'string') L[k] = labels[k]; });
const FILTERS = {
  get duet(){ return [{ name: L.duet, extensions: ['duet'] }]; },
  get open(){ return [{ name: L.open, extensions: ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif', 'avif', 'zip', 'cbz', 'duet'] }, { name: L.all, extensions: ['*'] }]; },
  get txt(){ return [{ name: L.txt, extensions: ['txt'] }]; },
  get epub(){ return [{ name: L.epub, extensions: ['epub'] }]; },
  get png(){ return [{ name: L.png, extensions: ['png'] }]; },
  get zip(){ return [{ name: 'ZIP', extensions: ['zip', 'cbz'] }]; },
  get pdf(){ return [{ name: 'PDF', extensions: ['pdf'] }]; },
};
async function readAsPayload(p){
  const buf = await fs.readFile(p);
  return { path: p, name: path.basename(p), data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
}
ipcMain.handle('open-file', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: FILTERS.open });
  if (r.canceled || !r.filePaths[0]) return null;
  return readAsPayload(r.filePaths[0]);
});
ipcMain.handle('read-path', async (_e, p) => readAsPayload(p));
// 복사해서 번역: 지시문+원문을 클립보드에 넣고, 채팅 AI의 답을 클립보드에서 읽는다 (사용자가 버튼을 누를 때만)
ipcMain.handle('clip-write', (_e, t) => { clipboard.writeText(String(t ?? '')); return true; });
ipcMain.handle('clip-read', () => clipboard.readText());
// 대사를 지운 그림을 디스크에 남겨 둔다 (껐다 켜도 다시 지우지 않게). 이름은 화면 쪽에서 만든 해시, 400MB를 넘으면 오래된 것부터 지운다
const eraseDir = () => path.join(app.getPath('userData'), 'erased');
const okName = n => /^[0-9a-f]{40}$/.test(String(n));
ipcMain.handle('erase-cache-get', async (_e, name) => {
  if (!okName(name)) return null;
  const f = path.join(eraseDir(), name + '.png');
  try { const b = await fss.promises.readFile(f); fss.promises.utimes(f, new Date(), new Date()).catch(() => {}); return b; } catch { return null; }
});
ipcMain.handle('erase-cache-put', async (_e, name, data) => {
  if (!okName(name)) return false;
  const dir = eraseDir(); await fss.promises.mkdir(dir, { recursive: true });
  await fss.promises.writeFile(path.join(dir, name + '.png'), Buffer.from(data));
  try {
    const all = await Promise.all((await fss.promises.readdir(dir)).map(async n => { const st = await fss.promises.stat(path.join(dir, n)); return { n, size: st.size, t: st.mtimeMs }; }));
    let total = all.reduce((a, x) => a + x.size, 0);
    for (const x of all.sort((a, b) => a.t - b.t)) { if (total <= 400 * 1024 * 1024) break; await fss.promises.rm(path.join(dir, x.n), { force: true }); total -= x.size; }
  } catch {}
  return true;
});
ipcMain.handle('pending-open', () => { const p = pendingOpen; pendingOpen = null; return p; });
ipcMain.handle('save-file', async (_e, { path: p, suggestedName, kind, data }) => {
  let target = p;
  if (!target) {
    const r = await dialog.showSaveDialog(win, { defaultPath: suggestedName, filters: FILTERS[kind] || [] });
    if (r.canceled || !r.filePath) return null;
    target = r.filePath;
  }
  await fs.writeFile(target, Buffer.from(data));
  return { path: target, name: path.basename(target) };
});
// 쪽 그림 내보내기: 사용자가 고른 폴더에만 쓴다 (이름은 파일 이름으로만)
let exportDir = null;
ipcMain.handle('export-dir', async () => {
  const r = await dialog.showOpenDialog(win, { title: L.exportDir, defaultPath: exportDir || app.getPath('pictures'), properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  return exportDir = r.filePaths[0];
});
ipcMain.handle('export-write', async (_e, name, data) => {
  if (!exportDir) throw new Error('no folder');
  const safe = path.basename(String(name)).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  if (!/\.png$/i.test(safe)) throw new Error('bad name');
  const p = path.join(exportDir, safe);
  await fs.writeFile(p, Buffer.from(data));
  return p;
});
ipcMain.handle('show-in-folder', (_e, p) => shell.showItemInFolder(p));
ipcMain.handle('open-external', (_e, url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); });

// ---- 번역 기록 라이브러리 (사용자가 고른 폴더에 .duet 파일로 오프라인 저장) ----
const zlib = require('zlib');
const fss = require('fs');
const INDEX = '.duet-index.json';
async function readProject(p){
  const buf = await fs.readFile(p);
  const raw = buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf;
  return JSON.parse(raw.toString('utf8'));
}
function metaOf(p, file, stat){
  const counts = [0, 0, 0, 0], sc = p.scan || {}, fin = sc.fin || [];
  // ✔ 끝냄 표시한 쪽의 말풍선은 확정으로 센다 (그 쪽은 다 된 쪽)
  for (const x of p.segs || []) { const pg = x.ln && sc.L?.[x.ln[0]]?.[0]; counts[pg && fin[pg - 1] ? 3 : (x.st || 0)]++; }
  // 만화 서재: 작품(series)·화(ep)·쪽 수·표지(첫 쪽 그림)·화 폴더
  return { id: p.id, title: p.title || path.basename(file, '.duet'), total: (p.segs || []).length, counts,
    modified: p.modified || stat.mtimeMs, srcLang: p.srcLang, tgtLang: p.tgtLang, path: file, name: path.basename(file),
    series: p.series || '', ep: p.ep || '', oneshot: !!p.oneshot, epDir: p.epDir || '', mode: sc.mode || '', pages: sc.files ? sc.files.length : (sc.pages ? sc.pages[1] - sc.pages[0] + 1 : 0), cover: sc.files?.[0] || '', todo: (sc.done || []).filter((d, i) => !d && !fin[i]).length, fin: fin.filter(Boolean).length };
}
ipcMain.handle('lib-default-dir', () => path.join(app.getPath('documents'), 'Duet Comic'));
ipcMain.handle('lib-choose-dir', async (_e, current) => {
  const r = await dialog.showOpenDialog(win, { title: L.chooseDir, defaultPath: current || app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
// 폴더의 .duet 파일 목록 + 요약 정보 (바뀐 파일만 다시 읽도록 색인 캐시 사용)
ipcMain.handle('lib-list', async (_e, dir) => {
  if (!dir) return [];
  await fs.mkdir(dir, { recursive: true });
  let cache = {};
  try { cache = JSON.parse(await fs.readFile(path.join(dir, INDEX), 'utf8')); } catch {}
  const names = (await fs.readdir(dir)).filter(n => /\.duet$/i.test(n));
  const next = {}, out = [];
  for (const n of names) {
    const file = path.join(dir, n);
    try {
      const st = await fs.stat(file);
      const c = cache[n];
      const meta = c && c.v === 5 && c.mtime === st.mtimeMs && c.size === st.size ? { ...c.meta, path: file, name: n } : metaOf(await readProject(file), file, st);
      next[n] = { v: 5, mtime: st.mtimeMs, size: st.size, meta }; out.push(meta);
    } catch { /* 손상된 파일은 건너뜀 */ }
  }
  fs.writeFile(path.join(dir, INDEX), JSON.stringify(next)).catch(() => {});
  return out.sort((a, b) => b.modified - a.modified);
});
// 안전한 저장: 임시 파일에 쓴 뒤 교체. 제목이 바뀌어 파일명이 달라지면 예전 파일을 정리
ipcMain.handle('lib-write', async (_e, dir, fileName, data, oldPath) => {
  await fs.mkdir(dir, { recursive: true });
  const target = path.join(dir, fileName), tmp = target + '.tmp';
  await fs.writeFile(tmp, Buffer.from(data));
  await fs.rename(tmp, target);
  if (oldPath && path.resolve(oldPath) !== path.resolve(target) && path.dirname(path.resolve(oldPath)) === path.resolve(dir)) {
    await fs.unlink(oldPath).catch(() => {});
  }
  return { path: target, name: fileName };
});
// 만화 서재: 저장 폴더/작품/화 폴더를 만든다 (같은 이름이 있으면 ‘(2)’를 붙인다)
const safeSeg = v => String(v || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim().slice(0, 80) || '_';
ipcMain.handle('lib-ep-dir', async (_e, base, series, ep) => {
  if (!base) throw new Error('no library folder');
  const root = path.join(base, safeSeg(series));
  let dir = path.join(root, safeSeg(ep)), k = 2;
  while (fss.existsSync(dir) && (await fs.readdir(dir)).length) dir = path.join(root, `${safeSeg(ep)} (${k++})`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
});
// 서재 안에서 화 폴더 옮기기 (끌어 놓아 작품·단편·분류 안 함으로 옮길 때). 서재 폴더 밖(사용자 원본 폴더)은 건드리지 않는다
ipcMain.handle('lib-move-dir', async (_e, from, base, series, ep) => {
  if (!from || !base) return from;
  const rel = path.relative(path.resolve(base), path.resolve(from));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !fss.existsSync(from)) return from;
  const root = path.join(base, safeSeg(series));
  let dir = path.join(root, safeSeg(ep)), k = 2;
  if (path.resolve(dir) === path.resolve(from)) return from;
  while (fss.existsSync(dir)) dir = path.join(root, `${safeSeg(ep)} (${k++})`);
  await fs.mkdir(root, { recursive: true });
  try { await fs.rename(from, dir); }
  catch { await fs.cp(from, dir, { recursive: true }); await fs.rm(from, { recursive: true, force: true }); }
  // 비게 된 예전 작품 폴더는 정리
  const oldRoot = path.dirname(from);
  if (path.resolve(oldRoot) !== path.resolve(base)) { try { if (!(await fs.readdir(oldRoot)).length) await fs.rmdir(oldRoot); } catch {} }
  return dir;
});
// 화 폴더에 쪽 그림 하나 쓰기 (이름은 파일 이름만, 그림 확장자만)
ipcMain.handle('lib-put-file', async (_e, dir, name, data) => {
  const safe = path.basename(String(name));
  if (!/\.(jpe?g|png|webp|bmp|gif|avif)$/i.test(safe) || !dir) throw new Error('bad name');
  const p = path.join(dir, safe);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(p, Buffer.from(data));
  return p;
});
// AI 지우개로 지운 곳(쪽마다 한 장): 바뀔 때마다 새 이름으로 저장하므로, 지금 쓰는 것보다 옛 판은 정리한다 (서재 안, 그 폴더의 ‘지운 그림’만)
ipcMain.handle('heal-clean', async (_e, base, dir, keep) => {
  if (!base || !dir || !Array.isArray(keep)) return 0;
  const d = path.resolve(dir, '지운 그림'), b = path.resolve(base);
  if (!d.toLowerCase().startsWith(b.toLowerCase() + path.sep)) return 0;
  const cur = new Map(keep.map(([t, n]) => [String(t), String(n || '')]));   // 쪽 열쇠 → 지금 쓰는 파일 ('' = 없음)
  let n = 0;
  for (const f of await fs.readdir(d).catch(() => [])) {
    const k = f.replace(/-[^-]+$/, '');
    if (/\.png$/i.test(f) && cur.has(k) && cur.get(k) !== f) { await fs.rm(path.join(d, f), { force: true }).catch(() => {}); n++; }   // 휴지통에 간 쪽의 것은 남긴다
  }
  return n;
});
// 화 폴더 안 쪽 그림 이름 바꾸기 (순서 바꾸기): 같은 폴더 안, 그림 확장자만. 임시 이름을 거쳐 두 번에 나눠 바꾼다
ipcMain.handle('lib-rename-files', async (_e, pairs) => {
  const ok = f => /\.(jpe?g|png|webp|bmp|gif|avif)$/i.test(f);
  const list = (pairs || []).filter(([a, b]) => a && b && a !== b).map(([a, b]) => [path.resolve(a), path.join(path.dirname(path.resolve(a)), path.basename(String(b)))]);
  const from = new Set(list.map(x => x[0]));
  for (const [a, b] of list) {
    if (!ok(a) || !ok(b) || !fss.existsSync(a)) throw new Error('bad file: ' + path.basename(a));
    if (fss.existsSync(b) && !from.has(b)) throw new Error(path.basename(b) + ' already exists');
  }
  const tag = '.duet-tmp-' + Date.now().toString(36), tmp = [];
  for (const [a, b] of list) { const t = a + tag; await fs.rename(a, t); tmp.push([t, b]); }
  for (const [t, b] of tmp) await fs.rename(t, b);
  return list.map(x => x[1]);
});
// PDF 안의 그림 꺼내기 (쪽을 다시 그리지 않고 들어 있는 그림 그대로)
ipcMain.handle('pdf-images', async (_e, data) => { try { return await require('./pdfimg').extract(Buffer.from(data)); } catch { return null; } });
// ---- 서재 휴지통: 저장 폴더 안 .duet-trash/<항목>/ 에 옮겨 두었다가 되살리거나 완전히 지운다 ----
const TRASH = '.duet-trash';
const inside = (base, p) => { const r = path.relative(path.resolve(base), path.resolve(p)); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
async function moveAny(from, to){
  try { await fs.rename(from, to); }
  catch { await fs.cp(from, to, { recursive: true }); await fs.rm(from, { recursive: true, force: true }); }
}
const freeName = p => { if (!fss.existsSync(p)) return p; const ext = path.extname(p), b = p.slice(0, p.length - ext.length); let k = 2; while (fss.existsSync(`${b} (${k})${ext}`)) k++; return `${b} (${k})${ext}`; };
// paths: 서재 안의 파일·폴더만. meta: 되살릴 때 쓰는 정보(종류·제목·지운 쪽의 말풍선 등)
ipcMain.handle('lib-trash-put', async (_e, base, meta, paths) => {
  if (!base) throw new Error('no library');
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6), dir = path.join(base, TRASH, id);
  await fs.mkdir(dir, { recursive: true });
  const moved = [];
  for (const [k, from] of (paths || []).entries()) {
    if (!from || !inside(base, from) || inside(path.join(base, TRASH), from) || !fss.existsSync(from)) continue;
    const name = k + '_' + path.basename(from);
    await moveAny(from, path.join(dir, name)); moved.push({ from, name });
  }
  await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify({ ...meta, id, deletedAt: Date.now(), moved }));
  return id;
});
ipcMain.handle('lib-trash-list', async (_e, base) => {
  const root = path.join(base || '', TRASH); if (!base || !fss.existsSync(root)) return [];
  const out = [];
  for (const id of await fs.readdir(root)) {
    try {
      const m = JSON.parse(await fs.readFile(path.join(root, id, 'meta.json'), 'utf8'));
      m.files = m.moved.map(x => path.join(root, id, x.name)); out.push(m);
    } catch {}
  }
  return out.sort((a, b) => b.deletedAt - a.deletedAt);
});
// 되살리기: 원래 자리로 (같은 이름이 있으면 " (2)"). 쪽(pages)은 화 폴더로 돌려놓고 새 경로를 돌려준다
ipcMain.handle('lib-trash-restore', async (_e, base, id, intoDir) => {
  const dir = path.join(base, TRASH, path.basename(String(id)));
  const m = JSON.parse(await fs.readFile(path.join(dir, 'meta.json'), 'utf8')), back = [];
  for (const x of m.moved) {
    let to = intoDir ? path.join(intoDir, 'r' + Date.now().toString(36) + '_' + path.basename(x.from)) : x.from;
    if (!inside(base, to)) to = path.join(base, path.basename(x.from));
    to = freeName(to); await fs.mkdir(path.dirname(to), { recursive: true });
    await moveAny(path.join(dir, x.name), to); back.push(to);
  }
  await fs.rm(dir, { recursive: true, force: true });
  return { meta: m, paths: back };
});
// 완전히 지우기 (Shift+Delete처럼 Windows 휴지통을 거치지 않는다). id가 없으면 휴지통 비우기
ipcMain.handle('lib-trash-purge', async (_e, base, id) => {
  if (!base) return false;
  const root = path.join(base, TRASH);
  await fs.rm(id ? path.join(root, path.basename(String(id))) : root, { recursive: true, force: true });
  return true;
});
ipcMain.handle('lib-trash', async (_e, p) => { if (fss.existsSync(p)) await shell.trashItem(p); return true; });
ipcMain.handle('open-folder', (_e, p) => shell.openPath(p));

// ---- 설정 저장: %APPDATA%\Duet Comic Translator\settings.json (API 키는 Windows DPAPI로 암호화) ----
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
ipcMain.on('settings-load', e => {
  if (!fss.existsSync(settingsFile())) { e.returnValue = JSON.stringify({ json: null, path: settingsFile() }); return; }
  try {
    const s = JSON.parse(fss.readFileSync(settingsFile(), 'utf8'));
    if (s.keysEnc) {
      s.keys = {};
      for (const [k, v] of Object.entries(s.keysEnc)) {
        try { s.keys[k] = safeStorage.decryptString(Buffer.from(v, 'base64')); } catch { /* 다른 PC·계정에서 복사된 키는 풀 수 없음 */ }
      }
      delete s.keysEnc;
    }
    e.returnValue = JSON.stringify({ json: JSON.stringify(s), path: settingsFile() });
  } catch (err) { e.returnValue = JSON.stringify({ json: null, path: settingsFile(), error: String(err?.message || err) }); }
});
ipcMain.handle('settings-save', (_e, json) => {
  try {
    const s = JSON.parse(json);
    if (safeStorage.isEncryptionAvailable()) {
      s.keysEnc = {};
      for (const [k, v] of Object.entries(s.keys || {})) if (v) s.keysEnc[k] = safeStorage.encryptString(String(v)).toString('base64');
      delete s.keys;
    }
    const f = settingsFile(), tmp = f + '.tmp';
    fss.mkdirSync(path.dirname(f), { recursive: true });
    fss.writeFileSync(tmp, JSON.stringify(s, null, 1));
    try { fss.renameSync(tmp, f); }
    catch { fss.copyFileSync(tmp, f); fss.unlinkSync(tmp); }   // 다른 프로그램이 잠깐 잡고 있으면 덮어쓰기로
    return { ok: true, path: f };
  } catch (err) { console.error('settings-save failed', err); return { ok: false, path: settingsFile(), error: String(err?.message || err) }; }
});

// ---- 네트워크: 렌더러의 CORS 제약 없이 AI API 호출 ----
ipcMain.handle('net-fetch', async (_e, id, url, init) => {
  if (!/^https?:\/\//i.test(url)) return { error: L.badUrl };
  guard.allowOnce(url);                              // 사용자가 시킨 AI 요청: 이 주소만 잠깐 연다
  const ctrl = new AbortController(); controllers.set(id, ctrl);
  try {
    const res = await net.fetch(url, { method: init.method || 'GET', headers: init.headers || {}, body: init.body ?? undefined, signal: ctrl.signal });
    const body = await res.text();
    return { status: res.status, statusText: res.statusText, headers: Object.fromEntries(res.headers.entries()), body };
  } catch (err) {
    if (ctrl.signal.aborted) return { aborted: true };
    return { error: err.message || String(err) };
  } finally { controllers.delete(id); }
});
// 스트리밍: 응답 머리(상태·헤더)를 먼저 돌려주고, 본문은 받는 대로 조각(net-chunk)으로 보낸다
ipcMain.handle('net-fetch-stream', async (e, id, url, init) => {
  if (!/^https?:\/\//i.test(url)) return { error: L.badUrl };
  guard.allowOnce(url);                              // 사용자가 시킨 AI 요청: 이 주소만 잠깐 연다
  const ctrl = new AbortController(); controllers.set(id, ctrl);
  const wc = e.sender;
  let res;
  try {
    res = await net.fetch(url, { method: init.method || 'GET', headers: init.headers || {}, body: init.body ?? undefined, signal: ctrl.signal });
  } catch (err) {
    controllers.delete(id);
    if (ctrl.signal.aborted) return { aborted: true };
    return { error: err.message || String(err) };
  }
  setImmediate(async () => {
    try {
      if (res.body) for await (const chunk of res.body) { if (wc.isDestroyed()) return; wc.send('net-chunk', id, chunk); }
      if (!wc.isDestroyed()) wc.send('net-end', id, null);
    } catch (err) {
      if (!wc.isDestroyed()) wc.send('net-end', id, ctrl.signal.aborted ? '__aborted' : (err.message || String(err)));
    } finally { controllers.delete(id); }
  });
  return { status: res.status, statusText: res.statusText, headers: Object.fromEntries(res.headers.entries()) };
});
ipcMain.on('net-abort', (_e, id) => controllers.get(id)?.abort());
