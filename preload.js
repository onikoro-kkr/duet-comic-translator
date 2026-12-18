// Duet — 렌더러에 노출하는 최소한의 네이티브 기능
const { contextBridge, ipcRenderer, webUtils } = require('electron');

// 스트리밍 응답 조각을 요청 id별로 전달 (등록 전에 도착한 조각은 잠시 모아 둔다)
const streams = new Map();
const pending = new Map();
const deliver = (id, kind, v) => {
  const s = streams.get(id);
  if (s) { if (kind === 'chunk') s.chunk(v); else { streams.delete(id); s.end(v); } }
  else { if (!pending.has(id)) pending.set(id, []); pending.get(id).push([kind, v]); }
};
ipcRenderer.on('net-chunk', (_e, id, chunk) => deliver(id, 'chunk', chunk));
ipcRenderer.on('net-end', (_e, id, err) => deliver(id, 'end', err));

contextBridge.exposeInMainWorld('duetNative', {
  isApp: true,
  pathForFile: f => { try { return webUtils.getPathForFile(f) || null; } catch { return null; } },
  openFile: () => ipcRenderer.invoke('open-file'),
  readPath: p => ipcRenderer.invoke('read-path', p),
  pendingOpen: () => ipcRenderer.invoke('pending-open'),
  clipWrite: t => ipcRenderer.invoke('clip-write', t),
  eraseCacheGet: name => ipcRenderer.invoke('erase-cache-get', name),
  eraseCachePut: (name, data) => ipcRenderer.invoke('erase-cache-put', name, data),
  clipRead: () => ipcRenderer.invoke('clip-read'),
  saveFile: opts => ipcRenderer.invoke('save-file', opts),
  exportDir: () => ipcRenderer.invoke('export-dir'),
  exportWrite: (name, data) => ipcRenderer.invoke('export-write', name, data),
  showInFolder: p => ipcRenderer.invoke('show-in-folder', p),
  openExternal: url => ipcRenderer.invoke('open-external', url),
  fetch: (id, url, init) => ipcRenderer.invoke('net-fetch', id, url, init),
  fetchStream: async (id, url, init, onChunk, onEnd) => {
    streams.set(id, { chunk: onChunk, end: onEnd });
    const head = await ipcRenderer.invoke('net-fetch-stream', id, url, init);
    if (head.error || head.aborted) streams.delete(id);
    for (const [kind, v] of pending.get(id) || []) deliver(id, kind, v);
    pending.delete(id);
    return head;
  },
  abortFetch: id => ipcRenderer.send('net-abort', id),
  settingsLoad: () => ipcRenderer.sendSync('settings-load'),
  settingsSave: json => ipcRenderer.invoke('settings-save', json),
  setLabels: labels => ipcRenderer.send('set-labels', labels),
  libDefaultDir: () => ipcRenderer.invoke('lib-default-dir'),
  libChooseDir: cur => ipcRenderer.invoke('lib-choose-dir', cur),
  libList: dir => ipcRenderer.invoke('lib-list', dir),
  libWrite: (dir, name, data, oldPath) => ipcRenderer.invoke('lib-write', dir, name, data, oldPath),
  libTrash: p => ipcRenderer.invoke('lib-trash', p),
  libEpDir: (base, series, ep) => ipcRenderer.invoke('lib-ep-dir', base, series, ep),
  libPutFile: (dir, name, data) => ipcRenderer.invoke('lib-put-file', dir, name, data),
  libRenameFiles: pairs => ipcRenderer.invoke('lib-rename-files', pairs),
  healClean: (base, dir, keep) => ipcRenderer.invoke('heal-clean', base, dir, keep),
  pdfImages: data => ipcRenderer.invoke('pdf-images', data),
  libTrashPut: (base, meta, paths) => ipcRenderer.invoke('lib-trash-put', base, meta, paths),
  libTrashList: base => ipcRenderer.invoke('lib-trash-list', base),
  libTrashRestore: (base, id, intoDir) => ipcRenderer.invoke('lib-trash-restore', base, id, intoDir),
  libTrashPurge: (base, id) => ipcRenderer.invoke('lib-trash-purge', base, id),
  libMoveDir: (from, base, series, ep) => ipcRenderer.invoke('lib-move-dir', from, base, series, ep),
  openFolder: p => ipcRenderer.invoke('open-folder', p),
  onOpenPath: cb => ipcRenderer.on('open-path', (_e, p) => cb(p)),
  onRequestClose: cb => ipcRenderer.on('request-close', () => cb()),
  confirmClose: () => ipcRenderer.invoke('confirm-close'),
  closeHold: on => ipcRenderer.invoke('close-hold', !!on),
  onUpdateStatus: cb => ipcRenderer.on('update-status', (_e, info) => cb(info)),
  installUpdate: () => ipcRenderer.invoke('update-install'),
  checkUpdate: () => ipcRenderer.invoke('update-check'),
  downloadUpdate: () => ipcRenderer.invoke('update-download'),
  listFonts: () => ipcRenderer.invoke('list-fonts'),
  updateState: () => ipcRenderer.invoke('update-state'),
  getAutoUpdate: () => ipcRenderer.sendSync('update-auto-get'),
  setAutoUpdate: on => ipcRenderer.invoke('update-auto-set', !!on),
  setUpdateLabels: l => ipcRenderer.send('update-labels', l),
  onUpdateInstallRequest: cb => ipcRenderer.on('update-install-request', () => cb()),
  openReleases: () => ipcRenderer.invoke('open-releases'),
  modelsStatus: () => ipcRenderer.invoke('models-status'),
  modelsDownload: groups => ipcRenderer.invoke('models-download', groups),
  modelsCancel: () => ipcRenderer.invoke('models-cancel'),
  modelsFolder: () => ipcRenderer.invoke('models-folder'),
  onModelsProgress: cb => { const f = (_e, i) => cb(i); ipcRenderer.on('models-progress', f); return () => ipcRenderer.off('models-progress', f); },
  version: (() => { try { return ipcRenderer.sendSync('app-version'); } catch { return ''; } })(),
});
