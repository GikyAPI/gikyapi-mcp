# Giky API MCP Server & CLI (`gikyapi-mcp`)

**Languages**: English | [日本語](docs/i18n/README.ja.md) | [한국어](docs/i18n/README.ko.md) | [Русский](docs/i18n/README.ru.md) | [Español](docs/i18n/README.es.md) | [Deutsch](docs/i18n/README.de.md) | [Français](docs/i18n/README.fr.md) | [Português (BR)](docs/i18n/README.pt-BR.md) | [繁體中文](docs/i18n/README.zh-TW.md)


[![Featured on Open Source Alternatives](https://www.opensourcealternatives.to/badge.svg)](https://www.opensourcealternatives.to/)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-gikyapi-gikyapi-mcp-4f88dc4b/badge.svg)](https://www.tensorblock.co/mcp/servers/github-gikyapi-gikyapi-mcp-4f88dc4b)


Official **Hosted Streamable HTTP MCP Server** (`https://gikyapi.com/mcp`), **Local Non-Blocking Stdio MCP Server** (`node giky-cli.mjs mcp`), and **Zero-Dependency CLI** for **[Giky API](https://gikyapi.com/)**.

Run **54 live multimodal AI models** — including **Seedance 2.5 / 2.0**, **Kling 4.0**, **Sora 2**, **Veo 3.1**, **Wan 3.0**, **MiniMax H3**, **Nano Banana 3**, **GPT Image 2.5**, **Midjourney**, **Seedream 5**, **Adobe Firefly**, **Magnific**, **Remini**, **AI Lip Sync**, **AI Talking Avatar**, **AI Video Dubbing**, **Text/Image-to-3D**, **Suno**, and **Udio** — directly from **Claude Code, Claude Desktop, Cursor, Codex, VS Code, Windsurf, Cline, and Gemini CLI**.

## Why Engineers Choose Giky API MCP

- **Hosted OAuth/Streamable HTTP OR Local Zero-Dependency Stdio**: Connect zero-install to `https://gikyapi.com/mcp`, or run `giky-cli.mjs mcp` locally with Node.js 18+ and zero `node_modules`.
- **Timeout-Safe Two-Stage Video Execution**: Video jobs return a `task_id` before 60-second MCP desktop timeouts hit — poll safely with `giky_task_status` without duplicate charges.
- **Pre-Submit Local Schema & Budget Guard (`GIKY_MAX_USD` / `--max-usd`)**: Validates every parameter against live `https://gikyapi.com/api/catalog` (`additionalProperties: false`) and calculates exact micro-USD cost BEFORE calling `POST /v1/tasks`.
- **Idempotent & Risk-Free Billing**: Automatic UUID `Idempotency-Key`, prepaid credits (`$1 = 100 credits`, starting from `$5`, 20 free signup credits worth `$0.20`, no subscriptions), and automatic credit restoration on failed tasks (`$0.00` charged on failure).

## Quick Connect (Hosted Streamable HTTP MCP)

### Claude Code
```bash
claude mcp add --transport http giky-api https://gikyapi.com/mcp
```

### Cursor (`~/.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "giky-api": {
      "url": "https://gikyapi.com/mcp"
    }
  }
}
```

### VS Code (`.vscode/mcp.json`)
```json
{
  "servers": {
    "giky-api": {
      "type": "http",
      "url": "https://gikyapi.com/mcp"
    }
  }
}
```

### Codex (`~/.codex/config.toml`)
```toml
[mcp_servers.giky-api]
url = "https://gikyapi.com/mcp"
```

### Local Stdio MCP (Claude Desktop & Offline File Uploads)
```json
{
  "mcpServers": {
    "giky-api": {
      "command": "node",
      "args": ["/path/to/giky-cli.mjs", "mcp"],
      "env": {
        "GIKY_API_KEY": "giky_live_...",
        "GIKY_MAX_USD": "2.00"
      }
    }
  }
}
```

### 1-Command Auto-Setup for All Installed Clients
```bash
curl -fsSLO https://gikyapi.com/cli/giky-cli.mjs
node giky-cli.mjs setup mcp --client all --mode hosted
```

## Available MCP Tools

| Tool | Description | Auth Required |
| --- | --- | --- |
| `giky_list_models` / `list_models` | Search all 54 live image, video, music & 3D models with starting prices | No (free) |
| `giky_model_schema` / `get_model` | Inspect exact parameter JSON schema, enums, ranges & live pricing matrix | No (free) |
| `giky_balance` / `get_balance` | Check prepaid credit balance in USD and credits (`$1 = 100 credits`) | API Key / OAuth |
| `giky_submit_task` / `create_task` | Validate inputs, enforce `GIKY_MAX_USD`, submit idempotent async task | API Key / OAuth |
| `giky_task_status` / `get_task` | Non-blocking poll of task progress, output URLs & optional sandboxed download | API Key / OAuth |
| `giky_upload_file` | Upload local reference images/audio (up to 15 MiB) via `POST /v1/uploads` | API Key / OAuth |

## CLI Usage

```bash
# Discover live models without an API key
node giky-cli.mjs models --kind video --available

# Inspect exact schema and pricing
node giky-cli.mjs schema seedance-2-5

# Dry-run validation + cost estimate (zero spend)
node giky-cli.mjs run seedance-2-0-fast \
  --operation text-to-video \
  -i prompt="Cinematic drone shot over misty coastal cliffs at sunrise" \
  -i resolution=720p -i duration_seconds=5 \
  --max-usd 1.00 --validate --json

# Run, wait, and download safely
node giky-cli.mjs run nano-banana-3 \
  -i prompt="Minimalist matte ceramic espresso cup on travertine stone, studio lighting" \
  -i resolution=1K -i aspect_ratio=1:1 -i output_format=png \
  --max-usd 0.10 --wait --out ./espresso.png
```

## Live Model Pricing Snapshot

| Model Slug | Name | Capabilities | Starting Price | Docs |
| --- | --- | --- | --- | --- |
| `adobe-firefly` | Adobe Firefly | text-to-image, image-to-image | $0.05/image | [Specs](https://gikyapi.com/models/adobe-firefly/) |
| `ai-bg-remover` | AI Cutout & Layer Split | image-to-image | $0.007143/image | [Specs](https://gikyapi.com/models/ai-bg-remover/) |
| `ai-image-outpainter` | AI Image Outpainter & Extender | image-to-image | $0.057143/image | [Specs](https://gikyapi.com/models/ai-image-outpainter/) |
| `ai-lip-sync` | AI Lip Sync Video | video-to-video | $0.042858/second | [Specs](https://gikyapi.com/models/ai-lip-sync/) |
| `ai-motion-control` | AI Motion Control | image-to-video | $0.18/second | [Specs](https://gikyapi.com/models/ai-motion-control/) |
| `ai-photo-eraser` | AI Photo Watermark & Object Eraser | image-to-image | $0.021429/image | [Specs](https://gikyapi.com/models/ai-photo-eraser/) |
| `ai-photo-relight` | AI Photo Relight & Restore | image-to-image | $0.057143/image | [Specs](https://gikyapi.com/models/ai-photo-relight/) |
| `ai-product-backdrop` | AI Product Studio Backdrop | image-to-image | $0.057143/image | [Specs](https://gikyapi.com/models/ai-product-backdrop/) |
| `ai-sound-effects` | AI Sound Effects & Video Foley | text-to-audio, video-to-video | $0.001429/second | [Specs](https://gikyapi.com/models/ai-sound-effects/) |
| `ai-talking-avatar` | AI Talking Avatar | image-to-video | $0.1/second | [Specs](https://gikyapi.com/models/ai-talking-avatar/) |
| `ai-text-to-3d` | Text to 3D Model | text-to-image | $0.685715/image | [Specs](https://gikyapi.com/models/ai-text-to-3d/) |
| `ai-vector-svg` | AI Vector SVG Generator | text-to-image | $0.142858/image | [Specs](https://gikyapi.com/models/ai-vector-svg/) |
| `ai-video-bg-remover` | AI Video Background Remover | video-to-video | $0.014286/second | [Specs](https://gikyapi.com/models/ai-video-bg-remover/) |
| `ai-video-dubbing` | AI Video Dubbing & Translation | video-to-video | $0.034286/second | [Specs](https://gikyapi.com/models/ai-video-dubbing/) |
| `ai-video-subtitles` | AI Video Subtitles & Captions | video-to-video | $0.157143/video | [Specs](https://gikyapi.com/models/ai-video-subtitles/) |
| `ai-virtual-try-on` | AI Virtual Try-On | image-to-image | $0.057143/image | [Specs](https://gikyapi.com/models/ai-virtual-try-on/) |
| `ai-vocal-isolator` | AI Vocal Remover & Audio Isolation | audio-to-music | $0.001429/second | [Specs](https://gikyapi.com/models/ai-vocal-isolator/) |
| `ai-voiceover-tts` | AI Voiceover & Multilingual TTS | text-to-audio | $0.017143/audio | [Specs](https://gikyapi.com/models/ai-voiceover-tts/) |
| `canva-ai` | Canva AI | text-to-image, image-to-image | $0.023143/image | [Specs](https://gikyapi.com/models/canva-ai/) |
| `dreamina` | Dreamina | text-to-video, image-to-video | $0.135715/second | [Specs](https://gikyapi.com/models/dreamina/) |

See the full 54-model catalog at [gikyapi.com/models/](https://gikyapi.com/models/) and calculate batch costs at [gikyapi.com/tools/api-cost-calculator/](https://gikyapi.com/tools/api-cost-calculator/).

## Running Unit Tests

```bash
npm test
```

## Links

- Official Website: https://gikyapi.com/
- Hosted MCP Documentation: https://gikyapi.com/mcp-server/
- REST API Docs & OpenAPI 3.1: https://gikyapi.com/docs/ · https://gikyapi.com/openapi.json
- Agent Skills Pack (26 Skills): https://github.com/GikyAPI/gikyapi-skills
- Python SDK: https://github.com/GikyAPI/gikyapi-python
- ComfyUI Nodes: https://github.com/GikyAPI/comfyui-gikyapi
- Support: support@gikyapi.com

## Glama MCP Server Listing

Browse tools, inspect quality scores, or test online with MCP Inspector on Glama:

[![Giky API MCP server](https://glama.ai/mcp/servers/@GikyAPI/gikyapi-mcp/badge)](https://glama.ai/mcp/servers/@GikyAPI/gikyapi-mcp)

- Live Glama Directory Page: https://glama.ai/mcp/servers/@GikyAPI/gikyapi-mcp
- Live LobeHub Marketplace Page: https://lobehub.com/mcp/gikyapi-gikyapi-mcp
- Live MCPBundles Marketplace Page: https://www.mcpbundles.com/skills/gikyapi-mcp-678d9e6bb9
