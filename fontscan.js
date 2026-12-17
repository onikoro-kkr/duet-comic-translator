// 이 PC의 글꼴 찾기 — 글꼴 파일의 이름표(name 테이블)를 직접 읽는다.
// 레지스트리 이름이 실제 글꼴 이름과 다른 경우, 사용자 폴더에만 깔린 글꼴, 클립 스튜디오·Adobe 등
// 다른 프로그램이 자기 폴더에 두고 쓰는 글꼴까지 찾아서, 실제 글꼴 이름(한국어 이름 우선)으로 돌려준다.
const fs = require('fs'), fsp = fs.promises, path = require('path');

const FONT_EXT = /\.(ttf|otf|ttc|otc)$/i;
const LANG_PREF = [0x412, 0x411, 0x804, 0x404, 0x409];   // 한국어 → 일본어 → 중국어 → 영어

async function readAt(fh, pos, len){
  const b = Buffer.alloc(len); const { bytesRead } = await fh.read(b, 0, len, pos); return b.subarray(0, bytesRead);
}
function utf16be(b){ const c = Buffer.from(b); c.swap16(); return c.toString('utf16le'); }

// 글꼴 하나(TTC면 여러 개)의 이름들: [{ fam: {lang: name}, gdi: {lang: name}, sub }]
async function facesOf(file){
  let fh; try { fh = await fsp.open(file, 'r'); } catch { return []; }
  try {
    const h = await readAt(fh, 0, 12); if (h.length < 12) return [];
    const tag = h.toString('latin1', 0, 4), v = h.readUInt32BE(0);
    let offs = [0];
    if (tag === 'ttcf') {
      const n = Math.min(h.readUInt32BE(8), 64), b = await readAt(fh, 12, 4 * n);
      offs = []; for (let i = 0; i + 4 <= b.length; i += 4) offs.push(b.readUInt32BE(i));
    } else if (!(v === 0x00010000 || tag === 'OTTO' || tag === 'true')) return [];
    const out = [];
    for (const o of offs) {
      const d = await readAt(fh, o, 12); if (d.length < 12) continue;
      const nt = Math.min(d.readUInt16BE(4), 200), dir = await readAt(fh, o + 12, 16 * nt);
      let no = -1, nl = 0;
      for (let i = 0; i + 16 <= dir.length; i += 16) if (dir.toString('latin1', i, i + 4) === 'name') { no = dir.readUInt32BE(i + 8); nl = dir.readUInt32BE(i + 12); }
      if (no < 0 || !nl) continue;
      const t = await readAt(fh, no, Math.min(nl, 1 << 20)); if (t.length < 6) continue;
      const cnt = t.readUInt16BE(2), so = t.readUInt16BE(4), names = { 1: {}, 2: {}, 16: {}, 17: {} };
      for (let r = 0; r < cnt; r++) {
        const p = 6 + r * 12; if (p + 12 > t.length) break;
        const pid = t.readUInt16BE(p), eid = t.readUInt16BE(p + 2), lang = t.readUInt16BE(p + 4), id = t.readUInt16BE(p + 6), len = t.readUInt16BE(p + 8), off = t.readUInt16BE(p + 10);
        if (!names[id]) continue;
        const s = t.subarray(so + off, so + off + len); if (s.length < len) continue;
        let str = '', lg;
        if (pid === 3 && (eid === 1 || eid === 10 || eid === 0)) { str = utf16be(s); lg = lang; }
        else if (pid === 0) { str = utf16be(s); lg = 0x409; }
        else if (pid === 1 && eid === 0 && lang === 0) { str = s.toString('latin1'); lg = 0x409; }
        else continue;
        str = str.replace(/\0/g, '').trim();
        if (str && !(lg in names[id] && pid !== 3)) names[id][lg] = str;
      }
      const fam = Object.keys(names[16]).length ? names[16] : names[1];
      if (!Object.keys(fam).length) continue;
      out.push({ fam, gdi: names[1], sub: names[2][0x409] || Object.values(names[2])[0] || '' });
    }
    return out;
  } catch { return []; } finally { await fh.close().catch(() => {}); }
}
const pick = m => { for (const l of LANG_PREF) if (m[l]) return m[l]; return Object.values(m)[0] || ''; };

async function walk(dir, depth, out, any){
  let ents; try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    if (out.length > 20000) return;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth > 0) await walk(p, depth - 1, out, any); }
    else if (FONT_EXT.test(e.name) || (any && !/\.[a-z0-9]{1,5}$/i.test(e.name))) out.push(p);
  }
}

// dirs: [{dir, depth, sys, any}] — sys: 윈도에 설치된 곳(이름으로 바로 쓸 수 있음), any: 확장자 없는 글꼴 파일(Adobe)도
async function scan(dirs, extraFiles = [], cache = {}){
  const seen = new Set(), fonts = new Map(), newCache = {};
  const add = (name, file, sys, regular) => {
    if (!name) return;
    const k = name.toLowerCase(), o = fonts.get(k);
    if (!o) fonts.set(k, { family: name, file, sys, regular });
    else if (!o.sys && sys) Object.assign(o, { file, sys, regular });
    else if (!o.regular && regular && o.sys === sys) Object.assign(o, { file, regular });
  };
  const list = [];
  for (const d of dirs) { const a = []; await walk(d.dir, d.depth, a, d.any); for (const f of a) list.push([f, d.sys]); }
  for (const f of extraFiles) list.push([f, true]);
  for (const [f, sys] of list) {
    const k = f.toLowerCase(); if (seen.has(k)) continue; seen.add(k);
    let st; try { st = await fsp.stat(f); } catch { continue; }
    const ck = `${f}|${st.size}|${st.mtimeMs}`;
    const faces = cache[ck] || await facesOf(f);
    newCache[ck] = faces;
    for (const fc of faces) {
      const regular = /^(regular|normal|book|roman|standard)$/i.test(fc.sub) || !fc.sub;
      add(pick(fc.fam), f, sys, regular);
      const g = pick(fc.gdi); if (g && g !== pick(fc.fam)) add(g, f, sys, true);   // “Noto Sans KR Medium” 처럼 굵기별 이름도 따로
    }
  }
  return { fonts: [...fonts.values()], cache: newCache };
}

module.exports = { facesOf, scan };
