Wer KI-Coding-Agenten wie **Claude Code, Cursor oder Windsurf** mit modernen Video-, Bild- und Musik-Generierungsmodellen (**Veo 3.1, Sora 2, Kling 3.0, Seedance 2.0, Wan 2.7, Nano Banana Pro, Suno v5**) verbinden möchte, stößt schnell auf das Integrationsproblem: jeder Anbieter nutzt eigene API-Keys, eigene Polling-Endpunkte und getrennte Abrechnungsmodelle.

Mit **`com.gikyapi/gikyapi-mcp`** stellt [Giky API](https://gikyapi.com/) einen im **Official MCP Registry (`registry.modelcontextprotocol.io`)** DNS-verifizierten Streamable-HTTP-MCP-Server bereit, über den **54+ multimodale KI-Modelle** einheitlich angesteuert werden können.

## Technische Eckdaten
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-gikyapi-gikyapi-mcp-4f88dc4b/badge.svg)](https://www.tensorblock.co/mcp/servers/github-gikyapi-gikyapi-mcp-4f88dc4b)


- **Offizielle MCP Registry ID**: `com.gikyapi/gikyapi-mcp` ([Registry-Eintrag](https://registry.modelcontextprotocol.io/v0.1/servers/com.gikyapi%2Fgikyapi-mcp/versions/latest))
- **Remote MCP Endpoint**: `https://gikyapi.com/mcp` (Streamable HTTP, keine lokale Installation nötig)
- **Live-Modellkatalog (JSON)**: `https://gikyapi.com/api/catalog` (54+ produktive Modelle)
- **Transparente Abrechnung**: `$1 = 100 Credits`, Mindestaufladung `$5`, **20 Gratis-Credits (`$0.20`) bei Anmeldung** und **`$0.00` für fehlgeschlagene Tasks** (automatische Rückerstattung).
- **Open-Source-Tools (MIT)**:
  - MCP-Server: [GikyAPI/gikyapi-mcp](https://github.com/GikyAPI/gikyapi-mcp)
  - 26 Agent Skills: [GikyAPI/gikyapi-skills](https://github.com/GikyAPI/gikyapi-skills)
  - ComfyUI Custom Nodes: [GikyAPI/comfyui-gikyapi](https://github.com/GikyAPI/comfyui-gikyapi)

## 1. Anbindung an Claude Code, Cursor & Windsurf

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

## 2. Einheitliche asynchrone REST-API (cURL & Automation)

Alle 54+ Modelle teilen sich exakt dasselbe Create-und-Poll-Schema:

```bash
# 1. Task erstellen
curl -s -X POST https://gikyapi.com/v1/tasks \
  -H "Authorization: Bearer $GIKY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "kling-3.0-text-to-video",
    "prompt": "Minimalist industrial product reveal in a sunlit Berlin design studio, macro 50mm lens",
    "aspect_ratio": "16:9"
  }'

# 2. Status abrufen (bei Fehler werden 0 Credits berechnet)
curl -s https://gikyapi.com/v1/tasks/TASK_ID \
  -H "Authorization: Bearer $GIKY_API_KEY"
```

## Fazit

Ob direkt aus Claude Code via MCP oder als Backend-API in n8n, Python und TypeScript: Ein einziger Endpoint für Video-, Bild- und Musikmodelle senkt den Wartungsaufwand erheblich und schützt durch automatische Fehler-Rückerstattung das Budget. Mehr unter [https://gikyapi.com/](https://gikyapi.com/).
