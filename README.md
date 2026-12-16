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
- **번역:** 뷰어의 ‘이 쪽 번역 / 전체 번역’ — Claude · Gemini · ChatGPT · OpenAI 호환 API. 교정 화면에서 문장별로 다듬고 TXT로 내보낼 수 있습니다.
- 그림·PDF를 창에 끌어다 놓으면 바로 글자 인식 창이 열립니다.

## 알아 둘 점
- 만화 방식은 인식 모델(약 530MB)이 필요합니다. 아직 설치 파일에 넣지 않았으므로, 개발 환경에서 `npm run vendor:manga`로 받아야 합니다. 모델이 없으면 만화 방식을 시작할 때 안내가 뜨고, 책·문서 방식은 그대로 동작합니다.
  - 모델 라이선스: Hugging Face 페이지는 Apache-2.0으로 표기돼 있지만 comic-text-detector 원본 저장소는 GPL-3.0으로 알려져 있어, 설치 파일에 묶어 배포할지는 확인 후 정해야 합니다.
- 자동 업데이트는 이 저장소의 공개(Publish)된 최신 릴리스를 봅니다. 저장소가 비공개면 사용자 PC에서 릴리스를 받을 수 없어 업데이트가 동작하지 않습니다.

## 개발
```bash
npm install
npm run vendor         # pdf.js · tesseract · onnxruntime-web · kuromoji 복사, 화면 언어 파일 생성
npm run vendor:manga   # 만화 방식에 필요한 모델 받기 (약 530MB, 한 번만)
npm start
npm run dist           # Windows 설치판·포터블 exe (dist/)
```
배포: `package.json`의 `version`을 올리고 `v1.0.1` 같은 태그를 push하거나 Actions 탭 → **Release → Run workflow** → Windows에서 빌드해 Releases에 공개합니다. 설치판 사용자에게는 자동 업데이트로 전달됩니다.

---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="branding/nyan-signal-studio-wide-white.svg">
    <img src="branding/nyan-signal-studio-wide.svg" alt="Nyan☆Signal Studio" width="360">
  </picture>
</p>
