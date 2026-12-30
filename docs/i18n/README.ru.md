# Подключение 54+ моделей генерации видео, изображений и музыки через официальный MCP-сервер (`com.gikyapi/gikyapi-mcp`)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-gikyapi-gikyapi-mcp-4f88dc4b/badge.svg)](https://www.tensorblock.co/mcp/servers/github-gikyapi-gikyapi-mcp-4f88dc4b)


Если вы используете **Claude Code, Cursor, Windsurf** или собираете автоматизации на Python/n8n, подключение нескольких моделей генерации видео и изображений (**Veo 3.1, Sora 2, Kling 3.0, Seedance 2.0, Wan 2.7, Nano Banana Pro, Suno v5**) обычно превращается в поддержку десятка разных API-ключей, несовместимых схем асинхронного опроса и отдельных балансов.

**[Giky API](https://gikyapi.com/)** опубликовал в **официальном реестре MCP (`registry.modelcontextprotocol.io`)** удалённый Streamable HTTP сервер **`com.gikyapi/gikyapi-mcp`**, который открывает доступ к **54+ мультимодальным моделям** через единый ключ и единый протокол.

## Проверенные технические характеристики

- **Official MCP Registry ID**: `com.gikyapi/gikyapi-mcp` ([проверить в реестре](https://registry.modelcontextprotocol.io/v0.1/servers/com.gikyapi%2Fgikyapi-mcp/versions/latest))
- **Удалённый Streamable HTTP endpoint**: `https://gikyapi.com/mcp` (не требует локального Node.js / Python окружения)
- **Актуальный каталог моделей (JSON)**: `https://gikyapi.com/api/catalog` (54+ работающих моделей)
- **Прозрачная тарификация**: `$1 = 100 кредитов`, минимальное пополнение `$5`, **20 бесплатных кредитов (`$0.20`) при регистрации** и **`$0.00` за неудачные задачи** (автоматический возврат кредитов при ошибке).
- **Open-source репозитории (MIT)**:
  - MCP-сервер: [GikyAPI/gikyapi-mcp](https://github.com/GikyAPI/gikyapi-mcp)
  - 26 Agent Skills: [GikyAPI/gikyapi-skills](https://github.com/GikyAPI/gikyapi-skills)
  - Ноды для ComfyUI: [GikyAPI/comfyui-gikyapi](https://github.com/GikyAPI/comfyui-gikyapi)

## 1. Подключение к Claude Code и Cursor

### Claude Code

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

## 2. Единый асинхронный REST API (Python)

```python
import os, time, requests

API_KEY = os.environ["GIKY_API_KEY"]
HEADERS = {"Authorization": f"Bearer {API_KEY}", "Content-Type": "application/json"}

task = requests.post(
    "https://gikyapi.com/v1/tasks",
    headers=HEADERS,
    json={
        "model": "kling-3.0-text-to-video",
        "prompt": "Кинематографичный ночной город под снегом, отражения неона на мокром асфальте, 35mm dolly shot",
        "aspect_ratio": "16:9",
    },
    timeout=30,
).json()["data"]["taskId"]

while True:
    info = requests.get(f"https://gikyapi.com/v1/tasks/{task}", headers=HEADERS, timeout=30).json()["data"]
    if info["status"] in ("completed", "succeeded"):
        print("Готово:", info["output"])
        break
    if info["status"] in ("failed", "error"):
        raise RuntimeError("Ошибка генерации (кредиты возвращены: $0.00)")
    time.sleep(5)
```

Подробная документация, живой список моделей и бесплатные 20 стартовых кредитов доступны на [https://gikyapi.com/](https://gikyapi.com/).
