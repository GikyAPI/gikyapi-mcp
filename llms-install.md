# Giky API MCP Server — Agent Installation Guide (`llms-install.md`)

Official Registry ID: `com.gikyapi/gikyapi-mcp`  
Remote Streamable HTTP Endpoint: `https://gikyapi.com/mcp`

## Recommended Setup (Zero Local Dependencies — Remote Streamable HTTP)

Add the following entry to your MCP settings (`cline_mcp_settings.json`, `mcp.json`, or Claude Desktop config):

```json
{
  "mcpServers": {
    "gikyapi": {
      "url": "https://gikyapi.com/mcp",
      "type": "streamableHttp",
      "headers": {
        "Authorization": "Bearer YOUR_GIKY_API_KEY"
      }
    }
  }
}
```

## Obtaining an API Key

1. Sign up at https://gikyapi.com/ (includes 20 free starter credits = $0.20, no card required).
2. Create an API key from your dashboard and replace `YOUR_GIKY_API_KEY` above.
3. Failed generation tasks are billed $0.00 (automatic credit refund).

## Verification

- Live model catalog (54+ models, no auth required): `GET https://gikyapi.com/api/catalog`
- Official MCP Registry record: `https://registry.modelcontextprotocol.io/v0.1/servers/com.gikyapi%2Fgikyapi-mcp/versions/latest`
