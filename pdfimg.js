// PDF 안에 들어 있는 그림을 꺼낸다 (쪽을 다시 그리지 않는다)
// - JPEG(DCTDecode): 원본 바이트 그대로 → 화질 손실 없음
// - 압축만 된 픽셀(FlateDecode, 회색·RGB·CMYK·색표): 원래 해상도 그대로 PNG
// - 그 밖(JPEG2000·CCITT·JBIG2 등): fallback 표시 → 화면 쪽(pdf.js)이 원래 해상도로 꺼낸다
// 쪽마다 내용(Do) 순서대로, 같은 그림이 여러 번 나오면 한 번만, 아주 작은 그림(장식·로고)은 뺀다
const zlib = require('zlib');
const { PDFDocument, PDFName, PDFDict, PDFArray, PDFRawStream, PDFRef, PDFNumber, PDFString, PDFHexString, decodePDFRawStream } = require('pdf-lib');

const MIN_SIDE = 64;
const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc32 = buf => { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, data){
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, bpc, colorType, rows, plte){
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = bpc; ihdr[9] = colorType; ihdr[10] = ihdr[11] = ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), ...(plte ? [chunk('PLTE', plte)] : []), chunk('IDAT', zlib.deflateSync(rows, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

async function extract(bytes){
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  if (doc.isEncrypted) return null;                       // 암호화된 스트림은 화면 쪽(pdf.js)에서
  const ctx = doc.context, look = o => ctx.lookup(o);
  const name = o => (o instanceof PDFName ? o.decodeText() : '');
  const num = o => { o = look(o); return o instanceof PDFNumber ? o.asNumber() : undefined; };
  const filters = d => { const f = look(d.get(PDFName.of('Filter'))); return f instanceof PDFArray ? f.asArray().map(x => name(look(x))) : f ? [name(f)] : []; };
  const content = s => { s = look(s); if (!(s instanceof PDFRawStream)) return ''; try { return Buffer.from(decodePDFRawStream(s).decode()).toString('latin1'); } catch { return ''; } };
  const seen = new Set(), out = [];

  // 색 공간 → { n: 채널 수, kind: gray|rgb|cmyk|indexed, ... }
  const colorSpace = cs => {
    cs = look(cs);
    if (cs instanceof PDFName) { const n = name(cs); return n === 'DeviceGray' || n === 'G' || n === 'CalGray' ? { kind: 'gray' } : n === 'DeviceRGB' || n === 'RGB' || n === 'CalRGB' ? { kind: 'rgb' } : n === 'DeviceCMYK' || n === 'CMYK' ? { kind: 'cmyk' } : null; }
    if (!(cs instanceof PDFArray)) return null;
    const a = cs.asArray(), t = name(look(a[0]));
    if (t === 'CalGray') return { kind: 'gray' };
    if (t === 'CalRGB') return { kind: 'rgb' };
    if (t === 'ICCBased') { const s = look(a[1]); const n = s?.dict ? num(s.dict.get(PDFName.of('N'))) : 0; return n === 1 ? { kind: 'gray' } : n === 3 ? { kind: 'rgb' } : n === 4 ? { kind: 'cmyk' } : null; }
    if (t === 'Indexed' || t === 'I') {
      const base = colorSpace(a[1]); if (!base || (base.kind !== 'rgb' && base.kind !== 'gray')) return null;
      const lk = look(a[3]); let tbl;
      if (lk instanceof PDFString || lk instanceof PDFHexString) tbl = Buffer.from(lk.asBytes());
      else if (lk instanceof PDFRawStream) tbl = Buffer.from(decodePDFRawStream(lk).decode());
      else return null;
      const hi = num(a[2]) ?? 255, cnt = Math.min(256, hi + 1), pal = Buffer.alloc(cnt * 3);
      for (let i = 0; i < cnt; i++) if (base.kind === 'rgb') tbl.copy(pal, i * 3, i * 3, i * 3 + 3); else pal[i * 3] = pal[i * 3 + 1] = pal[i * 3 + 2] = tbl[i] || 0;
      return { kind: 'indexed', pal };
    }
    return null;
  };

  const image = (s, w, h) => {
    const d = s.dict, f = filters(d);
    const raw = Buffer.from(s.contents);
    const pre = f.slice(0, -1), last = f[f.length - 1];
    const unflate = (buf, fs) => { for (const x of fs) { if (x === 'FlateDecode' || x === 'Fl') buf = zlib.inflateSync(buf); else return null; } return buf; };
    if (last === 'DCTDecode' || last === 'DCT') { const b = unflate(raw, pre); return b ? { ext: 'jpg', data: b } : null; }
    if (!f.every(x => x === 'FlateDecode' || x === 'Fl')) return null;
    if (d.get(PDFName.of('Decode'))) return null;
    const bpc = num(d.get(PDFName.of('BitsPerComponent'))) || 8, cs = colorSpace(d.get(PDFName.of('ColorSpace')));
    if (!cs) return null;
    let buf; try { buf = f.length ? zlib.inflateSync(raw) : raw; } catch { return null; }
    const dp = look(d.get(PDFName.of('DecodeParms'))), pred = dp instanceof PDFDict ? num(dp.get(PDFName.of('Predictor'))) || 1 : 1;
    if (pred !== 1 && pred < 10) return null;
    const ch = cs.kind === 'rgb' ? 3 : cs.kind === 'cmyk' ? 4 : 1;
    const rowBytes = Math.ceil(w * ch * bpc / 8);
    if (cs.kind === 'cmyk') {                                   // CMYK → RGB (8비트, 예측 없음만)
      if (bpc !== 8 || pred !== 1 || buf.length < rowBytes * h) return null;
      const rows = Buffer.alloc((w * 3 + 1) * h);
      for (let y = 0; y < h; y++) { let o = y * (w * 3 + 1) + 1, i = y * rowBytes; for (let x = 0; x < w; x++, i += 4) { const k = 255 - buf[i + 3]; rows[o++] = (255 - buf[i]) * k / 255; rows[o++] = (255 - buf[i + 1]) * k / 255; rows[o++] = (255 - buf[i + 2]) * k / 255; } }
      return { ext: 'png', data: png(w, h, 8, 2, rows) };
    }
    if (![1, 2, 4, 8, 16].includes(bpc) || (cs.kind === 'rgb' && bpc < 8) || (cs.kind === 'indexed' && bpc > 8)) return null;
    let rows;
    if (pred >= 10) { if (buf.length < (rowBytes + 1) * h) return null; rows = buf.subarray(0, (rowBytes + 1) * h); }   // 이미 PNG 줄 형식
    else { if (buf.length < rowBytes * h) return null; rows = Buffer.alloc((rowBytes + 1) * h); for (let y = 0; y < h; y++) buf.copy(rows, y * (rowBytes + 1) + 1, y * rowBytes, (y + 1) * rowBytes); }
    return { ext: 'png', data: png(w, h, bpc, cs.kind === 'rgb' ? 2 : cs.kind === 'indexed' ? 3 : 0, rows, cs.pal) };
  };

  const walk = (res, text, pageNo, depth, kRef) => {
    const xo = res instanceof PDFDict ? look(res.get(PDFName.of('XObject'))) : null;
    if (!(xo instanceof PDFDict)) return;
    const map = new Map(); for (const [k, v] of xo.entries()) map.set(k.decodeText(), v);
    const re = /\/([^\s\/\[\]()<>{}%]+)\s+Do\b/g; let m;
    while ((m = re.exec(text))) {
      const key = m[1].replace(/#([0-9a-fA-F]{2})/g, (_, x) => String.fromCharCode(parseInt(x, 16)));
      const ref = map.get(key); if (!ref) continue;
      const s = look(ref); if (!(s instanceof PDFRawStream)) continue;
      const st = name(look(s.dict.get(PDFName.of('Subtype'))));
      if (st === 'Form' && depth < 4) { const r2 = look(s.dict.get(PDFName.of('Resources'))) || res; walk(r2, content(s), pageNo, depth + 1, kRef); continue; }
      if (st !== 'Image') continue;
      const im = look(s.dict.get(PDFName.of('ImageMask')));
      if (im && im.toString() === 'true') continue;
      const id = ref instanceof PDFRef ? ref.toString() : null;
      const w = num(s.dict.get(PDFName.of('Width'))) || 0, h = num(s.dict.get(PDFName.of('Height'))) || 0;
      const k = kRef.k++;
      if (id && seen.has(id)) continue; if (id) seen.add(id);
      if (w < MIN_SIDE || h < MIN_SIDE) continue;
      let r = null; try { r = image(s, w, h); } catch {}
      out.push(r ? { page: pageNo, k, w, h, ext: r.ext, data: r.data } : { page: pageNo, k, w, h, fallback: true });
    }
  };
  doc.getPages().forEach((p, i) => {
    const node = p.node, c = look(node.get(PDFName.of('Contents')));
    const text = c instanceof PDFArray ? c.asArray().map(content).join('\n') : content(c);
    walk(node.Resources(), text, i + 1, 0, { k: 0 });
  });
  return { pages: doc.getPageCount(), images: out };
}
module.exports = { extract };
