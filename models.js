// 만화 기능에 쓰는 모델 파일 목록 (프로그램 안 ‘모델 받기’와 scripts/fetch-manga-models.js 가 함께 쓴다)
// 버전(revision)·크기·SHA-256 을 고정해 두고, 받은 파일이 다르면 버린다.
//   ocr   : 말풍선 찾기 + 일본어 만화 글자 읽기 (약 530MB)
//   erase : 말풍선 글자 지우기 (약 200MB)
//     · comic-text-detector  mayocream/comic-text-detector-onnx (Apache-2.0)
//     · manga-ocr            onnx-community/manga-ocr-base-ONNX ← kha-white/manga-ocr-base (Apache-2.0)
//     · lama-manga           mayocream/lama-manga-onnx (Apache-2.0) ← dreMaz/AnimeMangaInpainting (만화로 더 학습한 Big-LaMa)
//       지우기 모델은 big-lama·AOT·MI-GAN 과 실제 만화 그림으로 비교해서 골랐다 (README 참고).
const HF = 'https://huggingface.co';
const FILES = [
  { group: 'ocr', as: 'comic-text-detector.onnx', repo: 'mayocream/comic-text-detector-onnx', rev: 'a5d67ec772adef819ef5b0e7aa701fcf4c8bf74a', file: 'comic-text-detector.onnx',
    size: 94669756, sha: '1a86ace74961413cbd650002e7bb4dcec4980ffa21b2f19b86933372071d718f' },
  { group: 'ocr', as: 'manga-ocr-encoder.onnx', repo: 'onnx-community/manga-ocr-base-ONNX', rev: 'f9023406bb2f6b17df67bc4a327c56ecd20611f0', file: 'onnx/encoder_model.onnx',
    size: 343377067, sha: 'df35f64c2400ea860c70a2d06f2a1f99892374a78c89fcf35308076557a3863f' },
  { group: 'ocr', as: 'manga-ocr-decoder.onnx', repo: 'onnx-community/manga-ocr-base-ONNX', rev: 'f9023406bb2f6b17df67bc4a327c56ecd20611f0', file: 'onnx/decoder_model.onnx',
    size: 117445718, sha: '31ca14d6dee6b3966144e128d0481d5a91f5083cbced81fe7a9571713fa50cd4' },
  { group: 'ocr', as: 'manga-ocr-vocab.txt', repo: 'kha-white/manga-ocr-base', rev: 'aa6573bd10b0d446cbf622e29c3e084914df9741', file: 'vocab.txt', size: 24072 },
  { group: 'erase', as: 'lama-manga.onnx', repo: 'mayocream/lama-manga-onnx', rev: 'b55497aadbfcb9740e1ed16f008268d71b4f3f79', file: 'lama-manga.onnx',
    size: 207482644, sha: '4512adab295ee5a5e02ccd1bdf8d45dccbac88309d9cff1532ffd5de876f02a4' },
];
const urlOf = f => `${HF}/${f.repo}/resolve/${f.rev}/${f.file}`;
module.exports = { FILES, urlOf };
