# Como conectar 54+ modelos de vídeo, imagem e música de IA no Claude Code e Cursor via MCP oficial (`com.gikyapi/gikyapi-mcp`)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-gikyapi-gikyapi-mcp-4f88dc4b/badge.svg)](https://www.tensorblock.co/mcp/servers/github-gikyapi-gikyapi-mcp-4f88dc4b)


Ao integrar modelos generativos de vídeo, imagem e áudio (**Veo 3.1, Sora 2, Kling 3.0, Seedance 2.0, Wan 2.7, Nano Banana Pro, Flux, Suno v5**) em agentes de código ou pipelines de produção, o maior gargalo costuma ser manter várias chaves de API, formatos diferentes de polling assíncrono e faturamento fragmentado.

O **[Giky API](https://gikyapi.com/)** publicou no **Official MCP Registry (`registry.modelcontextprotocol.io`)** o servidor remoto Streamable HTTP **`com.gikyapi/gikyapi-mcp`**, permitindo orquestrar **mais de 54 modelos multimodais** com uma única chave e um único endpoint.

## Especificações verificadas

- **ID no Official MCP Registry**: `com.gikyapi/gikyapi-mcp` ([ver registro oficial](https://registry.modelcontextprotocol.io/v0.1/servers/com.gikyapi%2Fgikyapi-mcp/versions/latest))
- **Endpoint remoto Streamable HTTP**: `https://gikyapi.com/mcp` (sem instalação local obrigatória)
- **Catálogo em tempo real (JSON)**: `https://gikyapi.com/api/catalog` (54+ modelos ativos)
- **Cobrança transparente**: `$1 = 100 créditos`, recarga mínima `$5`, **20 créditos grátis no cadastro (`$0,20`)** e **`$0,00` por tarefas com falha** (reembolso automático).
- **Ecossistema Open Source (MIT)**:
  - Servidor MCP: [GikyAPI/gikyapi-mcp](https://github.com/GikyAPI/gikyapi-mcp)
  - 26 Agent Skills: [GikyAPI/gikyapi-skills](https://github.com/GikyAPI/gikyapi-skills)
  - Nós ComfyUI: [GikyAPI/comfyui-gikyapi](https://github.com/GikyAPI/comfyui-gikyapi)

## 1. Configuração rápida no Claude Code e Cursor

```bash
claude mcp add --transport http gikyapi https://gikyapi.com/mcp \
  --header "Authorization: Bearer YOUR_GIKY_API_KEY"
```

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

## 2. API REST assíncrona unificada (`POST /v1/tasks` e `GET /v1/tasks/{id}`)

```bash
curl -s -X POST https://gikyapi.com/v1/tasks \
  -H "Authorization: Bearer $GIKY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "kling-3.0-text-to-video",
    "prompt": "Pôr do sol cinematográfico na Avenida Paulista em São Paulo após a chuva, lente 35mm",
    "aspect_ratio": "16:9"
  }'
```

Explore os 54+ modelos ao vivo e comece com 20 créditos grátis em [https://gikyapi.com/](https://gikyapi.com/).
