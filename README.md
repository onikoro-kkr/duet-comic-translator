<p align="center">
  <img src="build/icon.png" alt="" width="96">
</p>

# Duet 만화 번역 (Duet Comic Translator)

**Nyan☆Signal Studio**에서 만든 만화·스캔본 번역 프로그램입니다. 스튜디오의 다른 프로그램 [Duet 소설 번역](https://github.com/onikoro-kkr/duet-translator), [Duet 만화 리더](https://github.com/onikoro-kkr/duet-comic-reader)와는 **별개의 프로그램**으로, 따로 설치하고 따로 실행합니다. 설정·API 키·번역 기록도 따로 저장합니다(기본 저장 폴더 `문서\Duet Comic`).

글자 인식과 뷰어는 [@ch4s30nw00](https://github.com/ch4s30nw00)님이 만들었습니다(처음에는 Duet 안의 ‘스캔본·만화 뷰어’로 들어갔다가 별도 프로그램으로 나왔습니다). 이 저장소의 변경은 `.github/CODEOWNERS`에 따라 그분에게 검토 요청이 갑니다.

## 설치
[Releases](../../releases)에서 `DuetComicTranslator-Setup-x.y.z.exe`(설치판) 또는 `DuetComicTranslator-Portable-x.y.z.exe`(포터블)를 받아 실행하세요. 서명되지 않은 앱이라 Windows 경고가 뜨면 **추가 정보 → 실행**을 누르면 됩니다. 설치판은 새 버전이 나오면 자동으로 업데이트됩니다(저장소가 공개 상태일 때).

## 하는 일
- 만화 쪽 그림(JPG·PNG·WEBP 등 여러 장)이나 스캔 PDF를 넣으면 **이 PC에서 글자를 읽습니다**(인터넷·AI·API 키 사용 안 함).
  - **만화:** comic-text-detector로 말풍선을 찾고, 일본어는 manga-ocr, 그 밖의 언어는 Tesseract로 읽습니다. 읽는 순서는 칸 사이 여백 기준입니다.
  - **책·문서:** Tesseract로 쪽 전체를 읽습니다. 가로/세로쓰기 자동 판별, 머리글·쪽번호·루비 제거, 문단 잇기.
- **뷰어:** 왼쪽에 원본 쪽, 오른쪽에 그 쪽의 원문·번역. 말풍선 번호, 클릭해서 고르기, 바로 고치기(되돌리기 포함), 말풍선 자리에 번역 얹어 보기.
- **원래 글자 지우기:** ‘말풍선에 번역 얹기’를 켜면 말풍선의 원래 글자를 지우고 그 자리에 번역을 얹습니다. 흰 말풍선처럼 바탕이 한 가지 색이면 그 색으로 바로 채우고, 그림·스크린톤 위의 글자는 만화로 학습한 지우기 모델(LaMa)이 배경을 되살려 지웁니다.
- **번역:** 뷰어의 ‘이 쪽 번역 / 전체 번역’ — Claude · Gemini · ChatGPT · OpenAI 호환 API. 교정 화면에서 문장별로 다듬고 TXT로 내보낼 수 있습니다.
- 그림·PDF를 창에 끌어다 놓으면 바로 글자 인식 창이 열립니다.

## 알아 둘 점
- **만화 모델은 처음 쓸 때 프로그램 안에서 받습니다.** 만화 방식을 처음 시작할 때 말풍선 찾기·글자 읽기 모델(약 530MB), 원래 글자 지우기를 처음 켤 때 지우기 모델(약 200MB)을 받을지 묻습니다. 받은 모델은 `%APPDATA%\Duet Comic Translator\models`에 저장되고, 이후에는 인터넷 없이 돌아갑니다. 받다가 끊기면 다음에 이어 받고, 크기와 SHA-256이 맞는 파일만 씁니다(목록: `models.js`).
  - 모델 라이선스: Hugging Face 페이지는 모두 Apache-2.0으로 표기돼 있습니다. 다만 comic-text-detector 원본 저장소는 GPL-3.0으로 알려져 있어, 설치 파일에 묶지 않고 사용자가 직접 받는 방식으로 두었습니다.
- **지우기 모델을 고른 방법:** 실제 만화 페이지 23곳(스크린톤·인물·배경 위)에 글자를 얹고 지운 뒤 원래 그림과 비교했습니다. 아래 수치는 지운 자리 기준이며, 높을수록 원래 그림에 가깝습니다.

  | 모델 | PSNR | SSIM | 크기 | 512px 한 조각 (CPU 4스레드, 앱 안) |
  |---|---|---|---|---|
  | **lama-manga** (채택) | **15.9** | **0.736** | 198MB | 약 7초 (1스레드 19초) |
  | big-lama (일반 사진용) | 13.6 | 0.507 | 198MB | — |
  | AOT (manga-image-translator 기본) | 12.9 | 0.456 | 22MB | 약 7초 (1스레드) |
  | MI-GAN | 12.6 | 0.475 | 27MB | 약 2초 (1스레드) |
  | OpenCV Telea (AI 없음) | 12.4 | 0.395 | — | 즉시 |

  한 쪽에서 그림 위 글자는 보통 몇 개뿐이라, 대부분은 단색 채우기로 즉시 끝나고 그림 위 글자만 AI로 지웁니다. GPU(WebGPU)를 쓸 수 있는 PC에서는 더 빠릅니다.
- 자동 업데이트는 이 저장소의 공개(Publish)된 최신 릴리스를 봅니다. 저장소가 비공개면 사용자 PC에서 릴리스를 받을 수 없어 업데이트가 동작하지 않습니다.

## 개발
```bash
npm install
npm run vendor         # pdf.js · tesseract · onnxruntime-web · kuromoji 복사, 화면 언어 파일 생성
npm run vendor:manga   # (개발용) 모델을 app/vendor/manga 로 받기 — 설치판은 프로그램 안에서 받음
npm start
npm run dist           # Windows 설치판·포터블 exe (dist/)
```
배포: `package.json`의 `version`을 올리고 `v1.0.1` 같은 태그를 push하거나 Actions 탭 → **Release → Run workflow** → Windows에서 빌드해 Releases에 공개합니다. 설치판 사용자에게는 자동 업데이트로 전달됩니다.
