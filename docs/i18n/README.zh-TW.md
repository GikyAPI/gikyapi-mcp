# 用官方 MCP 註冊表（`com.gikyapi/gikyapi-mcp`）一次串接 54+ 款 AI 影片、圖片與音樂生成模型（繁體中文開發指南）
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-gikyapi-gikyapi-mcp-4f88dc4b/badge.svg)](https://www.tensorblock.co/mcp/servers/github-gikyapi-gikyapi-mcp-4f88dc4b)


在實務上整合 **Veo 3.1、Sora 2、Kling 3.0、Seedance 2.0、Wan 2.7、Nano Banana Pro、Suno v5** 等多模態生成模型時，開發團隊最常遇到的痛點是：每家廠商的 API Key、非同步輪詢格式、錯誤處理與儲值帳單都不一樣。

**[Giky API](https://gikyapi.com/)** 已通過網域 DNS Ed25519 驗證並正式上架 **Official MCP Registry（`registry.modelcontextprotocol.io`）**，提供免本地安裝的遠端 Streamable HTTP MCP 伺服器 **`com.gikyapi/gikyapi-mcp`** 與統一非同步 REST API，讓你在 Claude Code、Cursor、Windsurf 或後端服務中用單一金鑰切換 54+ 模型。

## 核心規格與開源生態

- **官方 MCP 註冊表 ID**：`com.gikyapi/gikyapi-mcp`（[查看官方 JSON](https://registry.modelcontextprotocol.io/v0.1/servers/com.gikyapi%2Fgikyapi-mcp/versions/latest)）
- **遠端 MCP 端點**：`https://gikyapi.com/mcp`（Streamable HTTP，免安裝本地依賴）
- **即時模型目錄**：`https://gikyapi.com/api/catalog`（54+ 線上可用模型）
- **計費與風險保護**：`$1 = 100 credits`，最低儲值 `$5`，註冊即贈 **20 免費點數（`$0.20`）**，**失敗任務 `$0.00` 計費（自動退點）**
- **MIT 開源專案**：
  - MCP 伺服器：[GikyAPI/gikyapi-mcp](https://github.com/GikyAPI/gikyapi-mcp)
  - 26 套 Agent Skills：[GikyAPI/gikyapi-skills](https://github.com/GikyAPI/gikyapi-skills)
  - ComfyUI 自訂節點：[GikyAPI/comfyui-gikyapi](https://github.com/GikyAPI/comfyui-gikyapi)

## 1. 在 Claude Code / Cursor 中快速啟用

### Claude Code

```bash
claude mcp add --transport http gikyapi https://gikyapi.com/mcp \
  --header "Authorization: Bearer YOUR_GIKY_API_KEY"
```

### Cursor / Windsurf（`mcp.json`）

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

## 2. 統一非同步 REST API 範例（Python）

```python
import os, time, requests

API_KEY = os.environ["GIKY_API_KEY"]
HEADERS = {"Authorization": f"Bearer {API_KEY}", "Content-Type": "application/json"}

task_id = requests.post(
    "https://gikyapi.com/v1/tasks",
    headers=HEADERS,
    json={
        "model": "kling-3.0-text-to-video",
        "prompt": "台北 101 黃昏霓虹雨景，電影感 35mm 推鏡，柔和倒影",
        "aspect_ratio": "16:9",
    },
    timeout=30,
).json()["data"]["taskId"]

while True:
    data = requests.get(f"https://gikyapi.com/v1/tasks/{task_id}", headers=HEADERS, timeout=30).json()["data"]
    if data["status"] in ("completed", "succeeded"):
        print("輸出完成:", data["output"])
        break
    if data["status"] in ("failed", "error"):
        raise RuntimeError("任務失敗（已自動退點，實付 $0.00）")
    time.sleep(5)
```

立即前往 [https://gikyapi.com/](https://gikyapi.com/) 查看 54+ 模型即時清單並領取 20 點免費試用額度。
