# ComfyUI-Doctor

[繁中](README.zh-TW.md) | [简中](README.zh-CN.md) | [日本語](README.ja.md) | 한국어 | [Deutsch](README.de.md) | [Français](README.fr.md) | [Italiano](README.it.md) | [Español](README.es.md) | [English](../../README.md) |

<div align="center">
<img src="../../assets/icon.png" alt="ComfyUI Doctor">
</div>

ComfyUI-Doctor는 ComfyUI용 실시간 진단 및 디버깅 도우미입니다. 런타임 오류를 캡처하고, 관련 가능성이 높은 노드 컨텍스트를 식별하며, 실행 가능한 로컬 제안을 보여 줍니다. 선택적으로 LLM 채팅 workflow를 사용해 더 깊은 문제 해결도 할 수 있습니다.

## 최신 업데이트

최신 업데이트는 영어 README를 기준으로 합니다. [Latest Updates](../../README.md#latest-updates---click-to-expand)를 참조하세요.

## 주요 기능

- 시작 단계부터 ComfyUI console/error 출력을 실시간으로 캡처합니다.
- 22개의 core pattern과 36개의 community-extension pattern을 포함한 58개의 JSON 기반 오류 패턴 제안을 내장합니다.
- ComfyUI가 충분한 이벤트 데이터를 제공할 때 최근 workflow 실행 오류의 노드 컨텍스트를 검증하여 추출합니다.
- 공개 graph 근거가 있으면 적합한 중첩 validation error를 바깥쪽 subgraph에 표시하면서 원본 노드 정보를 유지합니다.
- 모델 자산 진단은 ComfyUI의 live model registry를 우선 사용하며 중첩 subgraph와 사용자 정의 확장자를 제한된 범위에서 검사합니다.
- 모델 경로에는 real-path containment를 적용하고 `Authorization` 및 `X-API-Key` 값은 항상 마스킹합니다.
- Doctor settings는 host setting-change telemetry를 비활성화하며 Desktop runtime identity와 private state storage source를 별도로 판정합니다.
- Doctor 사이드바는 **채팅**, **통계**, **설정** 페이지를 제공하며, **오류 보고서** 패널과 마찬가지로 ComfyUI의 라이트/다크 테마를 따릅니다.
- OpenAI-compatible services, Anthropic, Gemini, xAI, OpenRouter, Ollama, LMStudio를 통한 선택적 LLM 분석을 지원하며 통합 provider request/response 처리를 사용합니다.
- 외부 LLM 요청을 위해 경로, 키, 이메일, IP sanitization mode를 포함한 privacy controls를 제공합니다.
- 선택적 서버 측 credential store는 admin guarding과 encryption-at-rest를 지원합니다.
- 로컬 diagnostics, statistics, plugin trust report, telemetry controls, community feedback preview/submit tools를 제공합니다.
- Doctor API 실패 응답은 일관된 JSON error envelope를 사용합니다.
- UI와 제안은 영어, 번체 중국어, 간체 중국어, 일본어, 한국어, 독일어, 프랑스어, 이탈리아어, 스페인어를 지원합니다.
- 콜론과 특수 문자가 포함된 숫자 및 불투명 문자열 노드 ID를 보존합니다. Locate와 허용된 수정은 정확한 대상을 확인하며, 모호한 대상의 수정은 거부합니다.
- 코어 Switch/Branch 노드의 선택적 입력을 인식하면서 실제 필수 입력 누락과 끊어진 링크 진단은 유지합니다.
- 채팅 질문에는 기본적으로 워크플로가 포함되지 않으며, Settings에서 "채팅 질문과 함께 워크플로 보내기"를 켠 경우에만 전송됩니다(기본값 꺼짐). 채팅 답변은 허용 목록 방식의 sanitizer로 렌더링되며 답변 속 이미지는 표시되지 않습니다. 오류가 현재 열려 있는 워크플로와 다른 워크플로에서 발생한 경우에는 켜 두어도 전송되지 않습니다.
- 노드 ID가 잘못되었거나 중복된 노드도 진단 결과는 유지됩니다(Locate 및 수정 대상은 제공되지 않음). 하나의 비정상 필드 때문에 전체 workflow lint가 중단되지 않습니다.

## 스크린샷

<div align="center">
<img src="../../assets/chat-ui.png" alt="Doctor chat interface">
</div>

<div align="center">
<img src="../../assets/doctor-side-bar.png" alt="Doctor sidebar">
</div>

## 설치

### ComfyUI-Manager

1. ComfyUI를 열고 **Manager**를 클릭합니다.
2. **Install Custom Nodes**를 선택합니다.
3. `ComfyUI-Doctor`를 검색합니다.
4. 설치 후 ComfyUI를 다시 시작합니다.

### 수동 설치

```bash
cd ComfyUI/custom_nodes/
git clone https://github.com/rookiestar28/ComfyUI-Doctor.git
```

Clone 후 ComfyUI를 다시 시작하세요. Doctor는 시작 진단을 출력하고 `Doctor` 사이드바 항목을 등록합니다.

## 기본 사용법

### 자동 진단

설치 후 Doctor는 ComfyUI 런타임 출력을 수동으로 기록하고 traceback을 감지하며 알려진 오류 패턴과 매칭한 뒤 최신 진단을 사이드바와 선택적 오른쪽 보고서 패널에 표시합니다.
선택적 LLM 분석을 사용할 때 Doctor는 sanitization, node context, execution logs, workflow pruning, system information을 처리하는 동일한 구조화 pipeline에서 prompt context를 구성합니다.

오른쪽 **오류 보고서** 패널은 **최근 진단**을 **제안** 및 **캔버스에서 노드 찾기**와 함께 보여 주며, **채팅** 탭의 해당 오류 카드에는 **AI로 분석**이 추가됩니다.

<div align="center">
<img src="../../assets/error-report.png" alt="Doctor error report panel">
</div>

<div align="center">
<img src="../../assets/Analyze%20with%20AI.png" alt="Doctor chat error card with Locate Node on Canvas and Analyze with AI">
</div>

### Doctor 사이드바

ComfyUI 왼쪽 사이드바에서 **Doctor**를 엽니다. 제목 표시줄에는 상태 점, Doctor 버전, **GitHub** 링크가 표시되며 **채팅**, **통계**, **설정**으로 페이지를 전환합니다. 사이드바와 **오류 보고서** 패널은 ComfyUI의 라이트/다크 테마를 따릅니다.

- **채팅**: 최신 오류 컨텍스트를 검토하고, **캔버스에서 노드 찾기** 또는 **AI로 분석**을 사용하며, 후속 디버깅 질문을 하고, **수정 제안** 상자의 **적용**으로 제안된 수정을 적용하고, 진행 중인 답변은 **생성 중지**로 멈추며, 가장 최근 답변 아래의 **마지막 재생성**을 사용합니다.
- **통계**: 최근 오류 추세(**오류 통계**), **진단**, **신뢰 및 상태**, telemetry 제어, 피드백 도구(**빠른 커뮤니티 피드백 (GitHub PR)**)를 확인합니다. **진단 실행**은 중간에 멈추었거나 실행하지 못한 검사를 알려 주며, 점수는 완료된 검사만 반영합니다. 실행 중에는 두 번째 실행이 거부됩니다. **확인**과 **무시**는 다시 실행해도 유지됩니다.
- **설정**: 언어, LLM provider, base URL, model, privacy mode, 자동 열기 동작, 선택적 서버 측 credential storage를 선택합니다.
  설정은 **일반**(언어와 **Doctor 활성화 (재시작 필요)**), **AI 연결**, **개인정보 및 동작**으로 묶여 있습니다. **설정 저장**으로 변경 사항을 저장하며, 대부분은 UI를 새로 고치면 적용되고 Doctor 활성화에는 재시작이 필요합니다. **고급 키 저장소 (서버측)**는 **설정 저장** 아래의 접힌 섹션입니다.
  base URL은 ComfyUI 서버에서 승인된 LLM 대상이어야 합니다: 기본 제공 공식 provider, 로컬 Ollama/LM Studio, 또는 서버 운영자가 `DOCTOR_LLM_ALLOWED_BASE_URLS`에 나열한 URL입니다([Configuration and Security](../CONFIGURATION_SECURITY.md#llm-destinations) 참조). 서버에 저장된 키는 해당 키가 속한 대상에만 전송됩니다.

**캔버스에서 노드 찾기**와 **적용**은 오류가 발생한 워크플로에서만 동작합니다. 다른 워크플로가 열려 있으면 알림을 표시하고 거부합니다("이 오류는 현재 열려 있는 워크플로가 아닌 다른 워크플로에서 발생했습니다" 또는 "이 수정은 현재 열려 있는 워크플로가 아닌 다른 워크플로용입니다"). 원래 워크플로를 알 수 없으면 노드 클래스 확인만 적용됩니다.

<div align="center">
<img src="../../assets/statistics_panel.png" alt="Doctor statistics tab">
</div>

<div align="center">
<img src="../../assets/Diagnostics.png" alt="Doctor diagnostics and Trust and Health cards">
</div>

<div align="center">
<img src="../../assets/feedback.png" alt="Doctor community feedback form">
</div>

<div align="center">
<img src="../../assets/settings.png" alt="Doctor settings tab">
</div>

### Smart Debug Node

Canvas를 오른쪽 클릭해 **Smart Debug Node**를 추가하고, workflow output을 변경하지 않고 전달 데이터를 검사하도록 workflow 안에 배치합니다.

## 선택적 LLM 설정

Cloud provider는 session-only UI field, 환경 변수, 또는 선택적 admin-gated server store를 통해 credential을 제공해야 합니다. Ollama와 LMStudio 같은 로컬 provider는 cloud credential 없이 실행할 수 있습니다.
Doctor는 OpenAI-compatible APIs, Anthropic, Ollama의 provider-specific request/response 형식을 정규화하여 chat, single-shot analysis, model listing, connectivity check가 동일한 백엔드 동작을 공유하게 합니다.
선택적 서버 저장소는 설정의 **고급 키 저장소 (서버측)**이며, 열면 각 provider의 키가 어디서 오는지(**환경 변수**, **서버**, **없음**) 보여 줍니다.

<div align="center">
<img src="../../assets/key_store.png" alt="Doctor advanced key store">
</div>

권장 기본값:

- Cloud provider에는 **개인정보 보호 모드**를 **기본 (권장)** 또는 **엄격 (최대 개인정보 보호)**로 설정합니다.
- 공유 또는 production 유사 환경에서는 환경 변수를 사용합니다.
- 공유 서버에서는 `DOCTOR_ADMIN_TOKEN`과 `DOCTOR_REQUIRE_ADMIN_TOKEN=1`을 설정합니다. 토큰은 페이지를 불러올 때마다 한 번 **고급 키 저장소 (서버측)**에 입력하며, 인쇄 가능한 ASCII 문자만 사용하세요.
- local-only loopback convenience mode는 단일 사용자 데스크톱 용도로만 유지하세요. 연결 주소를 신뢰하므로 같은 머신의 리버스 프록시를 거치면 원격 요청도 로컬처럼 보이고, 실패한 관리자 시도에는 속도 제한이 없습니다.

## 문서

- [User Guide](../USER_GUIDE.md): UI walkthrough, diagnostics, privacy modes, LLM setup, feedback flow.
- [Architecture](../ARCHITECTURE.md): host startup, backend/frontend boundaries, data flows, security/storage boundaries, test lanes.
- [Configuration and Security](../CONFIGURATION_SECURITY.md): environment variables, admin guard behavior, credential storage, outbound safety, telemetry, CSP notes.
- [API Reference](../API_REFERENCE.md): public Doctor and debugger endpoints.
- [OpenAPI Contract](../openapi.json): machine-readable API contract.
- [Validation Guide](../VALIDATION.md): local full-gate commands and optional focused, integration, stress, compatibility, coverage, audit lanes.
- [Security Audit](../SECURITY_AUDIT.md): quarterly audit cadence, report template, manual checks, optional external scanners, evidence handling.
- [Plugin Guide](../PLUGIN_GUIDE.md): community plugin trust model and plugin authoring notes.
- [Plugin Migration](../PLUGIN_MIGRATION.md): migration tooling for plugin manifests and allowlists.
- [Outbound Safety](../OUTBOUND_SAFETY.md): static checker and outbound request safety rules.
- [Contributing](../../CONTRIBUTING.md): setup, development workflow, validation expectations, PR readiness.

## 지원되는 오류 패턴

패턴은 `patterns/` 아래의 JSON 파일로 저장되며 코드 변경 없이 업데이트할 수 있습니다.

| Pack | Count |
| --- | ---: |
| Core builtin patterns | 22 |
| Community extension patterns | 36 |
| **Total** | **58** |

Community pack은 현재 일반적인 ControlNet, LoRA, VAE, AnimateDiff, IPAdapter, FaceRestore, checkpoint, sampler, scheduler, CLIP failure modes를 다룹니다.

## 검증

로컬 CI-parity 검증에는 프로젝트 full-test script를 사용합니다.

```powershell
powershell -File scripts/run_full_tests_windows.ps1
```

```bash
bash scripts/run_full_tests_linux.sh
```

Full gate는 supply-chain checks, secrets detection, pre-commit hooks, host-like startup validation, backend unit tests, frontend unit tests, frontend Playwright E2E tests를 포함합니다. 명시적인 단계별 명령과 선택적 lanes는 [Validation Guide](../VALIDATION.md)를 참조하세요.

## 요구 사항

- ComfyUI custom-node 환경.
- Python 3.10 이상.
- Node.js는 개발 검증에만 필요합니다. Full gate에는 22.12 이상의 22.x 또는 24.x, `npm test` 단독 실행(frontend E2E)에는 `>=18 <26`이 필요합니다.
- ComfyUI의 bundled environment와 Python standard library 외에는 runtime Python package dependency가 필요하지 않습니다.
- ComfyUI를 리버스 프록시 하위 경로에서 제공해도 Doctor는 동작합니다. 모든 백엔드 호출이 호스트 자체 API를 거치므로 프록시는 `<base>/api/...`를 전달해야 합니다.

## 라이선스

MIT License

## 기여

오류 패턴과 문서 기여를 환영합니다. 코드 변경의 경우 pull request를 열기 전에 full validation gate를 실행하고, 생성된 로컬 상태, 로그, credential, 내부 planning file을 커밋하지 마세요.
