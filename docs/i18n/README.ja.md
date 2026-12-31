Claude Code・Cursor・Windsurf のような AI コーディングエージェントから、**Veo 3.1 / Sora 2 / Kling 3.0 / Seedance 2.0 / Wan 2.7 / Nano Banana Pro / Suno v5** などの動画・画像・音楽生成モデルを呼び出したい場合、従来はベンダーごとに異なる API キー・認証方式・非同期ポーリング仕様・課金管理を個別に実装する必要がありました。

本記事では、**公式 MCP レジストリ (`registry.modelcontextprotocol.io`)** に登録済みのリモート MCP サーバー **`com.gikyapi/gikyapi-mcp`**（[Giky API](https://gikyapi.com/)）を使い、1 つの設定ファイルと 1 つの API キーで **54 以上のマルチモーダル生成モデル** を Claude Code / Cursor / Python から統一的に呼び出す手順を解説します。

## なぜマルチモーダル生成に MCP サーバーを使うのか
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-gikyapi-gikyapi-mcp-4f88dc4b/badge.svg)](https://www.tensorblock.co/mcp/servers/github-gikyapi-gikyapi-mcp-4f88dc4b)


AI エージェント開発やコンテンツ制作の自動化パイプラインでは、次の 3 つがボトルネックになりがちです。

1. **モデルごとのエンドポイント・レスポンス構造の差異**
   動画生成（Veo 3.1、Sora 2、Kling 3.0、Seedance 2.0、Wan 2.7）、画像生成（Nano Banana Pro、Flux、GPT Image）、音楽生成（Suno v5）は、それぞれジョブ投入・ステータス確認・結果取得の仕様が異なります。
2. **ローカル MCP サーバーの環境構築コスト**
   Node.js や Python の依存関係をローカルに維持するより、**Streamable HTTP** に対応したリモート MCP エンドポイントへ直接接続する方が、チーム開発や CI/CD でも再現性が高くなります。
3. **失敗ジョブへの課金リスク**
   動画生成は 1 回あたりの単価が高いため、タイムアウトや上流エラー時に課金されるかどうかが実運用では重要です。Giky API は **失敗タスク `$0.00` 課金（自動返金）**、**`$1 = 100 クレジット`**、初回登録時 **20 クレジット（`$0.20` 相当）無料**、最低チャージ `$5` から検証できます。

## 公式 MCP レジストリでの検証情報

Giky API の MCP サーバーは、Anthropic / MCP 公式レジストリにドメイン DNS 認証（Ed25519）付きで公開されています。

- **Official MCP Registry ID**: `com.gikyapi/gikyapi-mcp`
- **Registry JSON**: `https://registry.modelcontextprotocol.io/v0.1/servers/com.gikyapi%2Fgikyapi-mcp/versions/latest`
- **Remote Streamable HTTP Endpoint**: `https://gikyapi.com/mcp`
- **オープンソースリポジトリ (MIT)**: [GikyAPI/gikyapi-mcp](https://github.com/GikyAPI/gikyapi-mcp)
- **ライブモデルカタログ JSON**: `https://gikyapi.com/api/catalog`（54 以上の本番稼働モデルを公開）

## 1. Claude Code / Cursor / Windsurf への設定方法

ローカルにパッケージをインストールせず、Streamable HTTP で直接接続できます。

### Claude Code の場合

```bash
claude mcp add --transport http gikyapi https://gikyapi.com/mcp \
  --header "Authorization: Bearer YOUR_GIKY_API_KEY"
```

### Cursor / Windsurf（`mcp.json`）の場合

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

設定を保存すると、エージェントから以下の操作を自然言語で実行できるようになります。

- ライブカタログの検索・コスト見積もり（モデル比較・解像度・秒数指定）
- Text-to-Video / Image-to-Video ジョブの投入とステータス監視
- 高解像度画像生成・画像編集・音楽トラック生成

## 2. 統一非同期 REST API（Python 実装例）

MCP だけでなく、バックエンドやバッチ処理からは 2 本のエンドポイント（ジョブ作成 + ステータス取得）だけで全 54+ モデルを切り替えられます。

```python
import os
import time
import requests

API_KEY = os.environ["GIKY_API_KEY"]
BASE_URL = "https://gikyapi.com"
HEADERS = {
    "Authorization": f"Bearer {API_KEY}",
    "Content-Type": "application/json",
}

# 1. タスク作成（モデル ID を差し替えるだけで Veo / Sora / Kling / Wan などを切替可能）
create_res = requests.post(
    f"{BASE_URL}/v1/tasks",
    headers=HEADERS,
    json={
        "model": "kling-3.0-text-to-video",
        "prompt": "Rainy Tokyo Shibuya crossing at dusk, neon reflections on wet asphalt, cinematic 35mm dolly shot",
        "aspect_ratio": "16:9",
    },
    timeout=30,
)
create_res.raise_for_status()
task_id = create_res.json()["data"]["taskId"]

# 2. 完了までポーリング（失敗タスクは自動的にクレジット返金）
while True:
    status_res = requests.get(
        f"{BASE_URL}/v1/tasks/{task_id}",
        headers=HEADERS,
        timeout=30,
    )
    status_res.raise_for_status()
    payload = status_res.json()["data"]
    state = payload.get("status")
    if state in ("completed", "succeeded"):
        print("Output URL:", payload.get("output"))
        break
    if state in ("failed", "error"):
        raise RuntimeError(f"Task failed (0 credits billed): {payload}")
    time.sleep(5)
```

> **Tip**: 利用可能な全モデル ID と現在のクレジット単価は、認証不要で `curl -s https://gikyapi.com/api/catalog | jq '.models | length'` からいつでも取得できます。

## 3. 26 種類のオープンソース Agent Skills & ComfyUI ノード

プロンプト設計やマルチステップの映像制作ワークフローをすぐ導入したい場合は、MIT ライセンスのスキル集と ComfyUI カスタムノードも公開されています。

- **26 MIT Agent Skills**（Claude Code / Cursor / Codex / SkillsDirectory 対応）: [GikyAPI/gikyapi-skills](https://github.com/GikyAPI/gikyapi-skills)
  - 映画監督ワークフロー、EC 商品動画生成、SNS ショート動画、SNS サムネイル、BGM 生成など 26 スキルを収録
- **ComfyUI Custom Nodes**（ComfyUI Registry 登録済み）: [GikyAPI/comfyui-gikyapi](https://github.com/GikyAPI/comfyui-gikyapi)

## まとめ

- 公式 MCP レジストリ (`com.gikyapi/gikyapi-mcp`) 経由で、インストール不要の Streamable HTTP 接続が可能
- 動画・画像・音楽の **54+ モデル** を単一の非同期 API / 単一クレジット残高で運用可能
- 初回 20 クレジット無料・失敗ジョブ `$0.00` 課金のため、プロトタイプから本番バッチ処理まで安全に組み込めます

ドキュメント・ライブカタログ・API キー発行は [https://gikyapi.com/](https://gikyapi.com/) から確認できます。
