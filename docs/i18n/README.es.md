Conectar agentes de código como **Claude Code, Cursor o Windsurf** a modelos de generación de video, imagen y música (**Veo 3.1, Sora 2, Kling 3.0, Seedance 2.0, Wan 2.7, Nano Banana Pro, Suno v5**) suele requerir mantener múltiples claves API, formatos de polling distintos y facturación separada por proveedor.

En esta guía práctica mostramos cómo usar **`com.gikyapi/gikyapi-mcp`**, el servidor MCP remoto registrado oficialmente en el **Official MCP Registry (`registry.modelcontextprotocol.io`)** por [Giky API](https://gikyapi.com/), para orquestar **más de 54 modelos multimodales** desde un solo endpoint Streamable HTTP o una sola API REST asíncrona.

## Arquitectura y verificación oficial
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-gikyapi-gikyapi-mcp-4f88dc4b/badge.svg)](https://www.tensorblock.co/mcp/servers/github-gikyapi-gikyapi-mcp-4f88dc4b)


- **ID en el Registro Oficial MCP**: `com.gikyapi/gikyapi-mcp` ([ver registro JSON](https://registry.modelcontextprotocol.io/v0.1/servers/com.gikyapi%2Fgikyapi-mcp/versions/latest))
- **Endpoint remoto Streamable HTTP**: `https://gikyapi.com/mcp` (cero dependencias locales)
- **Catálogo en vivo**: `https://gikyapi.com/api/catalog` (54+ modelos activos)
- **Modelo de créditos transparente**: `$1 = 100 créditos`, recarga mínima `$5`, **20 créditos gratis al registrarse (`$0.20`)** y **`$0.00` por tareas fallidas** (reembolso automático).
- **Ecosistema Open Source (MIT)**:
  - Servidor MCP: [GikyAPI/gikyapi-mcp](https://github.com/GikyAPI/gikyapi-mcp)
  - 26 Agent Skills: [GikyAPI/gikyapi-skills](https://github.com/GikyAPI/gikyapi-skills)
  - Nodos para ComfyUI: [GikyAPI/comfyui-gikyapi](https://github.com/GikyAPI/comfyui-gikyapi)

## 1. Configuración en Claude Code y Cursor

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

## 2. Integración por API REST asíncrona (Python)

Para automatizaciones, microservicios o pipelines de contenido, bastan dos endpoints (`POST /v1/tasks` y `GET /v1/tasks/{id}`):

```python
import os, time, requests

API_KEY = os.environ["GIKY_API_KEY"]
HEADERS = {"Authorization": f"Bearer {API_KEY}", "Content-Type": "application/json"}

res = requests.post(
    "https://gikyapi.com/v1/tasks",
    headers=HEADERS,
    json={
        "model": "kling-3.0-text-to-video",
        "prompt": "Amanecer cinematográfico sobre arquitectura moderna en Madrid, iluminación cálida 35mm, cámara lenta",
        "aspect_ratio": "16:9",
    },
    timeout=30,
)
task_id = res.json()["data"]["taskId"]

while True:
    status = requests.get(f"https://gikyapi.com/v1/tasks/{task_id}", headers=HEADERS, timeout=30).json()["data"]
    if status["status"] in ("completed", "succeeded"):
        print("Resultado listo:", status["output"])
        break
    if status["status"] in ("failed", "error"):
        raise RuntimeError("La tarea falló (0 créditos cobrados)")
    time.sleep(5)
```

## Conclusión

Con un solo punto de integración (`https://gikyapi.com/mcp` + REST unificada), puedes comparar modelos de video, imagen y audio sin reescribir adaptadores ni asumir costes por tareas fallidas. Puedes revisar el catálogo completo y obtener tus 20 créditos iniciales en [https://gikyapi.com/](https://gikyapi.com/).
