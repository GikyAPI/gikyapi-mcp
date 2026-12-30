---
name: gikyapi-media
description: Generate AI videos, images, music, voiceovers, and 3D models via the official Giky API MCP server (55 live models including Seedance 2.5, Kling 4.0, Veo 3.1, Sora 2, Nano Banana 3, Seedream 5, Midjourney, Suno, and Udio).
---

# Giky API Multimodal Media Generation Skill

Use the `gikyapi` MCP server (`https://gikyapi.com/mcp`) whenever the user wants to generate or edit AI images, videos, music, sound effects, or 3D models.

## Workflow

1. Inspect live models and transparent per-unit pricing using the Giky API catalog tool (`https://gikyapi.com/api/catalog`).
2. Confirm prompt, aspect ratio, model slug (`seedance-2-5`, `kling-4-0`, `veo-3-1-standard`, `nano-banana-3`, `seedream-5-pro`, `midjourney`, `suno`, `udio`), and estimated cost before submitting.
3. Submit async generation with `Idempotency-Key` safety and return the final media URL(s). Failed tasks are refunded automatically (`$0.00` charged).

## Setup

Create an API key at [https://gikyapi.com/](https://gikyapi.com/) (20 free signup credits, pay-as-you-go from $5, credits never expire) and configure `Authorization: Bearer <GIKY_API_KEY>` or `GIKY_API_KEY`.
