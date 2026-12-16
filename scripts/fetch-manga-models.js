// 개발용: 만화 기능의 모델 파일을 app/vendor/manga 로 내려받는다 (목록은 models.js).
// 설치한 프로그램은 처음 쓸 때 프로그램 안에서 받으므로 이 스크립트가 필요 없다.  node scripts/fetch-manga-models.js
//   · comic-text-detector  말풍선·글자 영역 검출   (Hugging Face: mayocream/comic-text-detector-onnx, Apache-2.0 표기)
//   · manga-ocr            일본어 만화 글자 인식   (Hugging Face: onnx-community/manga-ocr-base-ONNX ← kha-white/manga-ocr-base, Apache-2.0)
// 버전(revision)과 SHA-256 을 고정해 두고, 받은 파일이 다르면 지운다. 받다가 끊기면 다시 실행하면 이어 받는다.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const OUT = path.join(__dirname, '..', 'app', 'vendor', 'manga');
const { FILES, urlOf } = require('../models.js');
const sha256 = f => new Promise((res, rej) => { const h = crypto.createHash('sha256'); fs.createReadStream(f).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej); });
const mb = n => (n / 1048576).toFixed(1) + 'MB';

async function fetchOne(f) {
  const dst = path.join(OUT, f.as), part = dst + '.part';
  if (fs.existsSync(dst) && fs.statSync(dst).size === f.size) { console.log(`  있음   ${f.as} (${mb(f.size)})`); return; }
  let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
  if (have > f.size) { fs.rmSync(part); have = 0; }
  if (have < f.size) {
    const url = urlOf(f);
    const res = await fetch(url, { headers: have ? { Range: `bytes=${have}-` } : {}, redirect: 'follow' });
    if (!res.ok) throw new Error(`${f.as}: HTTP ${res.status}`);
    if (have && res.status !== 206) { have = 0; fs.rmSync(part, { force: true }); }
    const ws = fs.createWriteStream(part, { flags: have ? 'a' : 'w' });
    let got = have, last = 0;
    for await (const chunk of res.body) {
      if (!ws.write(chunk)) await new Promise(r => ws.once('drain', r));
      got += chunk.length;
      if (got - last > 32 * 1048576) { last = got; console.log(`  받는 중 ${f.as} ${mb(got)} / ${mb(f.size)}`); }
    }
    await new Promise((r, j) => ws.end(e => e ? j(e) : r()));
  }
  if (fs.statSync(part).size !== f.size) throw new Error(`${f.as}: 크기가 다릅니다 (${fs.statSync(part).size} ≠ ${f.size}). 다시 실행하면 이어 받습니다.`);
  if (f.sha && await sha256(part) !== f.sha) { fs.rmSync(part); throw new Error(`${f.as}: SHA-256 이 다릅니다. 파일을 지웠습니다.`); }
  fs.renameSync(part, dst);
  console.log(`  받음   ${f.as} (${mb(f.size)})`);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of FILES) await fetchOne(f);
  console.log('manga models →', OUT);
})().catch(e => { console.error(String(e.message || e)); process.exit(1); });
