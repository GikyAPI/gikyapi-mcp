AI 코딩 에이전트(Claude Code, Cursor, Windsurf)나 백엔드 파이프라인에서 **Veo 3.1, Sora 2, Kling 3.0, Seedance 2.0, Wan 2.7, Nano Banana Pro, Suno v5** 같은 멀티모달 생성 모델을 호출하려면, 그동안 모델 제공사마다 별도의 API 키, 비동기 폴링 규격, 결제 수단을 각각 관리해야 했습니다.

이 글에서는 **공식 MCP 레지스트리(`registry.modelcontextprotocol.io`)**에 등록된 원격 Streamable HTTP MCP 서버 **`com.gikyapi/gikyapi-mcp`** ([Giky API](https://gikyapi.com/))를 사용해 **단 하나의 API 키와 설정으로 54개 이상의 AI 영상·이미지·음악 모델을 통합 호출하는 실전 방법**을 정리합니다.

## 핵심 스펙 요약
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-gikyapi-gikyapi-mcp-4f88dc4b/badge.svg)](https://www.tensorblock.co/mcp/servers/github-gikyapi-gikyapi-mcp-4f88dc4b)


- **공식 MCP 레지스트리 ID**: `com.gikyapi/gikyapi-mcp` ([레지스트리 메타데이터 확인](https://registry.modelcontextprotocol.io/v0.1/servers/com.gikyapi%2Fgikyapi-mcp/versions/latest))
- **원격 MCP 엔드포인트**: `https://gikyapi.com/mcp` (로컬 설치 불필요, Streamable HTTP 지원)
- **실시간 모델 카탈로그**: `https://gikyapi.com/api/catalog` (54+ 라이브 모델 공개)
- **과금 정책**: `$1 = 100 크레딧`, 최소 충전 `$5`, 신규 가입 시 **20 크레딧(`$0.20`) 무료 제공**, **실패한 작업 `$0.00` 과금(자동 환불)**
- **오픈소스 생태계 (MIT)**:
  - MCP 서버: [GikyAPI/gikyapi-mcp](https://github.com/GikyAPI/gikyapi-mcp)
  - 26개 에이전트 스킬: [GikyAPI/gikyapi-skills](https://github.com/GikyAPI/gikyapi-skills)
  - ComfyUI 커스텀 노드: [GikyAPI/comfyui-gikyapi](https://github.com/GikyAPI/comfyui-gikyapi)

## 1. Claude Code / Cursor / Windsurf에 10초 만에 연동하기

### Claude Code CLI

```bash
claude mcp add --transport http gikyapi https://gikyapi.com/mcp \
  --header "Authorization: Bearer YOUR_GIKY_API_KEY"
```

### Cursor / Windsurf (`mcp.json`)

```json
{
  "mcpServers": {
    "gikyapi": {
      "url": "https://gikyapi.com/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_GIKY_API_KEY"
      }
    }
  }
}
```

연동 후 에이전트에 자연어로 모델 목록 조회, 크레딧 비용 비교, Text-to-Video / Image-to-Video / 이미지 편집 / 음악 생성 작업을 바로 지시할 수 있습니다.

## 2. 통합 비동기 REST API 호출 예시 (Node.js / TypeScript)

프론트엔드/백엔드 서비스에서도 두 개의 엔드포인트(`POST /v1/tasks`, `GET /v1/tasks/{id}`)만으로 모든 모델을 교체할 수 있습니다.

```ts
const API_KEY = process.env.GIKY_API_KEY!;
const BASE = "https://gikyapi.com";

async function generateMedia() {
  const createRes = await fetch(`${BASE}/v1/tasks`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "kling-3.0-text-to-video",
      prompt: "Seoul Han River skyline at twilight, cinematic drone shot, soft reflections on water, 4k",
      aspect_ratio: "16:9",
    }),
  });

  const { data } = await createRes.json();
  const taskId = data.taskId;

  while (true) {
    const res = await fetch(`${BASE}/v1/tasks/${taskId}`, {
      headers: { Authorization: `Bearer ${API_KEY}` },
    });
    const statusPayload = (await res.json()).data;

    if (["completed", "succeeded"].includes(statusPayload.status)) {
      console.log("생성 완료:", statusPayload.output);
      return statusPayload.output;
    }
    if (["failed", "error"].includes(statusPayload.status)) {
      throw new Error("작업 실패 (크레딧 자동 환불 처리됨)");
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
}
```

## 3. 실무에서 유용한 포인트

1. **실패 작업 0원 과금**: 영상 생성 파이프라인에서 타임아웃이나 업스트림 오류가 발생해도 크레딧이 자동 환불되므로 배치 처리 비용 예측이 쉽습니다.
2. **모델 벤치마크 전환 비용 최소화**: `model` 필드 값만 바꾸면 Veo 3.1, Sora 2, Kling 3.0, Seedance 2.0, Wan 2.7 간 A/B 테스트를 코드 수정 없이 진행할 수 있습니다.
3. **26개 무료 MIT 스킬 번들**: 쇼츠 영상 제작, 이커머스 상품 영상, 썸네일 생성, 사운드트랙 생성 등 바로 쓸 수 있는 에이전트 워크플로우를 GitHub에서 무료로 가져다 쓸 수 있습니다.

자세한 문서와 무료 20 크레딧 테스트는 [Giky API 공식 사이트](https://gikyapi.com/)에서 바로 시작할 수 있습니다.
