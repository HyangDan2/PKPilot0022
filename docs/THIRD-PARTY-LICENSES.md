# Third-party Licenses — LUMINÉA R2.0.0-poc.2 (GEISLI Engine v2.0)

WO-R2-POC-CORRECTION §10 (WP-09). 이 문서는 배포물에 포함된 제3자 구성요소와 그 의무를 **확인된 사실**과
**미확인 항목**으로 나누어 기록합니다. 확인되지 않은 적합성을 PASS로 선언하지 않습니다.

## 1. 배포물 구성

| 자산 | 위치 (빌드 산출물) | 형식 | 교체 가능성 |
| --- | --- | --- | --- |
| OpenCascade WASM (`replicad_single.wasm`) | `dist/assets/replicad_single-*.wasm` (별도 파일, 인라인 아님) | WebAssembly 바이너리 | **교체 가능** — HTML/JS와 분리된 정적 자산이며, CAD Worker가 `?url`로 참조 |
| CAD Worker (`cad.worker-*.js`) | `dist/assets/` | ES Module Worker | 교체 가능 |
| Trace Worker (`trace.worker-*.js`) | `dist/assets/` | ES Module Worker | 교체 가능 |
| App bundle (`index-*.js`) | `dist/assets/` | ES Module | 교체 가능 |
| 스타일 (`index-*.css`) | `dist/assets/` | CSS | 교체 가능 |

외부 CDN·외부 API 호출은 없습니다(UAT에서 page request host를 검사: 127.0.0.1 외 0건). WASM은 same-origin
정적 자산으로만 로드됩니다.

## 2. 구성요소와 라이선스

| 구성요소 | 버전 | 라이선스 (package metadata) | 용도 | 근거 파일 |
| --- | --- | --- | --- | --- |
| `replicad-opencascadejs` (OpenCascade.js 커스텀 빌드: OCCT 7.x + Emscripten 바인딩) | 1.2.1 | **LGPL-2.1-only** | CAD B-Rep 커널 (STEP Read/Write, Tessellation, B-Rep 빌드) | `node_modules/replicad-opencascadejs/LICENSE` (GNU LGPL 2.1 전문, 504행) |
| `three` | 0.169.0 | MIT | 3D Viewport 렌더링 | `node_modules/three/LICENSE` |
| `react`, `react-dom` | 18.3.1 | MIT | UI | `node_modules/react/LICENSE` |
| `vite` | 5.4.11 | MIT | 빌드 | (dev 의존성, 배포물 미포함) |
| `vitest` | 2.1.8 | MIT | 테스트 | (dev 의존성, 배포물 미포함) |

## 3. LGPL-2.1 의무 (OpenCascade WASM)

이 프로젝트는 OpenCascade 기반 WASM을 **동적 링크 형태**(별도 정적 자산 + Worker가 런타임에 로드)로
사용합니다. LGPL-2.1 §6에 따라 배포 시 다음을 이행해야 합니다.

1. **저작권·라이선스 고지**: 본 문서와 `node_modules/replicad-opencascadejs/LICENSE` 전문을 배포물에
   포함합니다. 앱 내 `About → Third-party License`에서도 라이브러리 이름·버전·라이선스를 표시합니다.
2. **대응 소스 제공 (Corresponding Source)**: WASM을 빌드한 소스(OpenCascade.js 래퍼 + OCCT)를
   동일 버전으로 제공해야 합니다.
   - 래퍼: <https://github.com/replicad-opencascadejs> (npm `replicad-opencascadejs@1.2.1`)
   - OCCT: <https://dev.opencascade.org/> (OCCT 7.x, 래퍼 빌드 설정에 명시된 리비전)
   - **UNVERIFIED**: 이 저장소는 대응 소스를 직접 호스팅하지 않습니다. 정식 배포(사내/외부) 전에
     (a) npm tarball 및 OCCT 릴리스 소스를 함께 제공하거나 (b) 배포 페이지에 소스 링크를 명시하는
     절차가 필요합니다. 이행 주체와 방식은 PO 결정 사항입니다.
3. **교체 가능성 (Relinking)**: 사용자가 LGPL 라이브러리를 수정 버전으로 교체해도 앱이 동작해야 합니다.
   본 빌드는 WASM을 별도 파일로 두고 `new URL('...wasm', import.meta.url)`로 로드하므로, 동일 인터페이스의
   WASM으로 교체 가능합니다. 앱 코드는 WASM 내부 심볼에 정적으로 링크되어 있지 않습니다.
4. **재배포 조건**: WASM 또는 Worker를 재배포할 경우 LGPL 고지·라이선스 전문·대응 소스 위치를 함께
   제공해야 합니다. 본 저장소의 `LICENSE`(앱 코드)와 별개입니다.

## 4. 확인된 사실 / 미확인 항목

- **확인됨**: 의존성 4종의 `package.json` 라이선스 필드, LGPL 전문 파일 존재, WASM이 별도 정적 자산으로
  번들됨(UAT: 외부 요청 0건), Worker가 런타임에 WASM을 로드함.
- **미확인 (UNVERIFIED)**: 상용/외부 배포 시 LGPL §6 대응 소스 제공 방식의 법적 충족 여부, OCCT 7.x의
  예외 조항 적용 범위, 사내 배포 정책과의 정합성. 법률 검토는 수행하지 않았습니다.
- **미확인 (UNVERIFIED)**: STEP 스키마 AP242/AP214 쓰기 시 OCCT 내부 서드파티(예: FreeType 등) 구성요소의
  개별 고지 필요 여부. 현재 빌드 산출물에는 별도 고지 파일이 없습니다.

## 5. 앱 코드

LUMINÉA / GEISLI Engine 애플리케이션 코드와 데모 형상은 © 2026 HD2Lab 입니다. 데모 형상은 개발 검증용
합성 데이터이며 실제 제품 사양이 아닙니다.
