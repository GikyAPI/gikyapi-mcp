Connecter des agents de développement comme **Claude Code, Cursor ou Windsurf** à plusieurs modèles de génération vidéo, image et musique (**Veo 3.1, Sora 2, Kling 3.0, Seedance 2.0, Wan 2.7, Nano Banana Pro, Suno v5**) oblige généralement à maintenir autant de clés API, de boucles de polling et de comptes de facturation que de fournisseurs.

Avec **`com.gikyapi/gikyapi-mcp`**, [Giky API](https://gikyapi.com/) propose un serveur MCP distant Streamable HTTP enregistré dans le **Registre Officiel MCP (`registry.modelcontextprotocol.io`)** afin d'orchestrer **54+ modèles multimodaux** via un seul endpoint et une seule API REST asynchrone.

## Spécifications vérifiées
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-gikyapi-gikyapi-mcp-4f88dc4b/badge.svg)](https://www.tensorblock.co/mcp/servers/github-gikyapi-gikyapi-mcp-4f88dc4b)


- **ID Officiel MCP Registry** : `com.gikyapi/gikyapi-mcp` ([consulter l'entrée officielle](https://registry.modelcontextprotocol.io/v0.1/servers/com.gikyapi%2Fgikyapi-mcp/versions/latest))
- **Endpoint distant Streamable HTTP** : `https://gikyapi.com/mcp` (zéro installation locale requise)
- **Catalogue temps réel (JSON)** : `https://gikyapi.com/api/catalog` (54+ modèles actifs)
- **Tarification transparente** : `$1 = 100 crédits`, recharge minimale `$5`, **20 crédits offerts à l'inscription (`$0.20`)** et **`$0.00` facturé sur les tâches en échec** (remboursement automatique).
- **Écosystème Open Source (MIT)** :
  - Serveur MCP : [GikyAPI/gikyapi-mcp](https://github.com/GikyAPI/gikyapi-mcp)
  - 26 Agent Skills : [GikyAPI/gikyapi-skills](https://github.com/GikyAPI/gikyapi-skills)
  - Nœuds ComfyUI : [GikyAPI/comfyui-gikyapi](https://github.com/GikyAPI/comfyui-gikyapi)

## 1. Configuration en 10 secondes dans Claude Code et Cursor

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

## 2. API REST asynchrone unifiée (Python)

Tous les modèles partagent exactement deux endpoints : `POST /v1/tasks` et `GET /v1/tasks/{id}`.

```python
import os, time, requests

API_KEY = os.environ["GIKY_API_KEY"]
HEADERS = {"Authorization": f"Bearer {API_KEY}", "Content-Type": "application/json"}

res = requests.post(
    "https://gikyapi.com/v1/tasks",
    headers=HEADERS,
    json={
        "model": "kling-3.0-text-to-video",
        "prompt": "Vue cinématographique sur la Seine à Paris au crépuscule, reflets dorés, travelling lent 35mm",
        "aspect_ratio": "16:9",
    },
    timeout=30,
)
task_id = res.json()["data"]["taskId"]

while True:
    data = requests.get(f"https://gikyapi.com/v1/tasks/{task_id}", headers=HEADERS, timeout=30).json()["data"]
    if data["status"] in ("completed", "succeeded"):
        print("Sortie prête :", data["output"])
        break
    if data["status"] in ("failed", "error"):
        raise RuntimeError("Échec de la génération (0 crédit facturé)")
    time.sleep(5)
```

Découvrez le catalogue complet et testez gratuitement avec 20 crédits sur [https://gikyapi.com/](https://gikyapi.com/).
