# ariana-asset-api

Animated game asset generation pipeline that runs on your VPS alongside [Ariana](https://github.com/ariana-dot-dev/ariana). Upload a video, get back transparent sprites, spritesheets, GIFs, or Lottie animations — game-engine ready, no separate SaaS account needed.

---

## How this started

### The tweet

I was scrolling on the night of February 24th, 2026 and saw this:

> **Anicet** @AniC_dev
> *"starting to use Ariana for gamedev and now I need (animated) assets generation built in"*

> **Paulo** @paulo_kombucha
> *"Nice, let's build that API then"*

That's it. That's the whole brief. Anicet is using Ariana as his gamedev IDE and he needs animated asset generation — specifically the ability to take a video of a character and get back transparent sprites he can drop straight into his engine. Paulo runs [videobgremover.com](https://videobgremover.com), which does exactly that kind of video processing. He saw the tweet and said let's go.

I saw that exchange and I wanted to build it.

---

### How I thought about it before touching code

The first thing I did was understand both sides before writing a single line.

**Ariana** is an open-source agentic IDE. It runs Claude-powered agents on remote VPS instances — the agents can edit code, manage git, run your app, browse the web with computer use, all in the background on a Hetzner VPS. It streams the desktop back to you so you can watch. It's TypeScript, it's self-hosted, and crucially — the agents already live on a server. That matters.

**VideoBGRemover** does frame-by-frame AI background removal for videos, no green screen needed. It outputs PNG sequences, spritesheets, GIFs, WebP, and Lottie JSON. It supports 4K. It has an API on paid plans. Paulo built it. He's the one saying let's build this API, so the processing infrastructure already exists.

**What does a gamedev actually need in their workflow?** I thought through it step by step:

1. You have a character animation — recorded, AI-generated, whatever
2. You need the background gone — every frame, cleanly
3. You need it in a format your engine can actually consume
   - Phaser wants a spritesheet PNG + a JSON atlas
   - Godot wants individual frames or an AtlasTexture
   - Unity wants a sprite sheet with metadata
   - Web games want GIF or Lottie
4. You want to do all of this **without leaving your IDE or switching tabs**

The missing piece is the glue between "video of a walking knight" and "Phaser-ready spritesheet sitting in my project folder."

**Why run it on the user's VPS alongside Ariana instead of as a separate SaaS?**

Because Ariana is already self-hosted. The user already has a server. If I ship this as a sidecar Docker service that comes up with `docker compose up`, there's nothing new to manage. No new account, no new billing portal, no separate dashboard. The assets land directly in the VPS's filesystem, which is already where the Ariana agents are working on the project. It's just there.

The Ariana integration is an MCP server. Claude agents communicate via the Model Context Protocol — it's how they call external tools. If I wrap this API as an MCP server that Ariana can spawn as a subprocess, then Ariana agents can call `generate_sprite_from_video` mid-session, the same way they'd call any other tool. The agent asks for a sprite, gets a job ID back, polls until it's done, and the file is already on disk next to the game code. That's the workflow.

**Architecture decisions:**

The two hard parts are different problems:
- **Processing** — stripping backgrounds (VideoBGRemover handles this, it's their core product)
- **Packaging** — turning the output into game-engine-ready formats (this is what I'm building on top)

Between them I need a job queue because video processing takes time — sometimes minutes. The API needs to accept the upload, return immediately with a job ID, and let a background worker handle the slow part. BullMQ on Redis is the right tool: it handles retries, backoff, concurrency limits, and works well with Node.

---

## Architecture

```
Ariana Agent (Claude)
  └─ MCP Server (stdio subprocess)
       └─ REST API  (port 3741)
            ├─ POST /assets/from-video  ──► BullMQ Queue
            ├─ POST /assets/from-image  ──►      │
            └─ GET  /jobs/:id                    ▼
                                           Worker Process
                                                │
                                        VideoBGRemover API
                                                │
                                        ┌───────▼────────┐
                                        │  Spritesheet   │
                                        │  Packer (sharp)│
                                        └───────┬────────┘
                                                │
                                          Local Storage
                                          /data/assets/
```

| Service | What it does |
|---|---|
| `asset-api` | Hono REST API — accepts uploads, returns job IDs immediately |
| `asset-worker` | BullMQ worker — submits to VideoBGRemover, unpacks result, packs spritesheet |
| `asset-mcp` | MCP server over stdio — exposes tools to Ariana agents |
| `redis` | Job queue + job metadata store |

---

## Quick start

### 1. Clone and configure

```bash
git clone https://github.com/yourname/ariana-asset-api
cd ariana-asset-api
cp .env.example .env
```

Edit `.env` — the only required field is your VideoBGRemover API key:

```env
VIDEOBGREMOVER_API_KEY=your_key_here
PUBLIC_BASE_URL=https://your-vps.com   # or http://localhost:3741 for local dev
```

Get an API key from [videobgremover.com](https://videobgremover.com) — API access is available on paid plans, contact `paul@videobgremover.com` or check your API Dashboard.

### 2. Run

```bash
npm install
npm run build
docker compose up -d
```

That starts all four services. The API is live at `:3741`.

### 3. Connect to Ariana

Add this to your Ariana MCP configuration (`~/.ariana/mcp.json` or via the Ariana settings UI):

```json
{
  "mcpServers": {
    "asset-api": {
      "command": "node",
      "args": ["/path/to/ariana-asset-api/dist/mcp/server.js"],
      "env": {
        "ASSET_API_URL": "http://localhost:3741"
      }
    }
  }
}
```

Your Ariana agents now have three new tools available:
- `generate_sprite_from_video` — strip BG from video, get sprites
- `generate_sprite_from_image` — strip BG from image, get transparent PNG
- `check_asset_job` — poll a job for status + download URL

---

## Integration guide for the Ariana team

If you're on the Ariana team and want to ship this as a first-class built-in feature rather than something users self-configure, here's exactly what I'd do.

### Option A — Ship it as a bundled sidecar (recommended)

The cleanest path is to add this service to Ariana's own `docker-compose.yml`. When a user spins up Ariana, the asset API comes up alongside it automatically.

**In Ariana's `docker-compose.yml`, add:**

```yaml
asset-api:
  image: ghcr.io/yourname/ariana-asset-api:latest
  restart: unless-stopped
  ports:
    - "3741:3741"
  environment:
    - REDIS_URL=redis://redis:6379
    - VIDEOBGREMOVER_API_KEY=${VIDEOBGREMOVER_API_KEY:-}
    - STORAGE_PATH=/data/assets
    - PUBLIC_BASE_URL=${ARIANA_PUBLIC_URL:-http://localhost:3741}
  volumes:
    - asset-storage:/data/assets
  depends_on:
    redis:
      condition: service_healthy

asset-worker:
  image: ghcr.io/yourname/ariana-asset-api:latest
  restart: unless-stopped
  command: node dist/queue/worker.js
  environment:
    - REDIS_URL=redis://redis:6379
    - VIDEOBGREMOVER_API_KEY=${VIDEOBGREMOVER_API_KEY:-}
    - STORAGE_PATH=/data/assets
    - PUBLIC_BASE_URL=${ARIANA_PUBLIC_URL:-http://localhost:3741}
  volumes:
    - asset-storage:/data/assets
  depends_on:
    redis:
      condition: service_healthy

# add to volumes:
volumes:
  asset-storage:
```

Ariana already has Redis for its own use — point `REDIS_URL` at that same instance and drop the separate Redis service.

**Then in Ariana's backend**, register the MCP server automatically for every agent session. Instead of users manually editing `mcp.json`, Ariana's agent spawner should include it:

```typescript
// In Ariana's agent spawner (wherever MCPServerConfig is built)
const defaultMcpServers: MCPServerConfig[] = [
  // ...existing servers
  {
    name: "asset-api",
    command: "node",
    args: ["/app/asset-api/dist/mcp/server.js"],
    env: {
      ASSET_API_URL: "http://asset-api:3741", // internal Docker network
    },
  },
];
```

If the `VIDEOBGREMOVER_API_KEY` env var isn't set, the asset API boots but returns `503` with a helpful message on any processing endpoint. The tool shows up in the agent but tells the user to configure their key in Ariana's settings panel.

### Option B — Settings UI integration

Add a **"Game Assets"** section to Ariana's settings panel where users paste their VideoBGRemover API key. Ariana stores it and injects it into the asset-api container at runtime.

The settings panel should show:
- API key field (masked input)
- A test button that hits `GET /health` and then makes a dummy request to validate the key
- Status indicator: "Asset generation active" / "API key missing"

**Backend route to update the key at runtime** (Ariana backend calls into the running container):

```typescript
// POST /internal/config — only accessible on the Docker internal network
app.post("/internal/config", async (c) => {
  const { videobgremoverApiKey } = await c.req.json();
  process.env.VIDEOBGREMOVER_API_KEY = videobgremoverApiKey;
  return c.json({ ok: true });
});
```

### Option C — Direct tool injection (no MCP server process)

If Ariana's team prefers not to run the MCP server as a separate process, you can inline the asset tools directly into Ariana's existing Claude tool definitions. The MCP server is just a thin wrapper — the real logic is the REST API. Ariana agents can call the REST API directly:

```typescript
// Tool definition Ariana injects into its Claude system prompt / tool list
{
  name: "generate_sprite_from_video",
  description: "Remove background from a video and generate game-ready sprites. Returns jobId.",
  async execute({ filePath, outputFormat }) {
    const form = new FormData();
    form.append("file", fs.createReadStream(filePath), path.basename(filePath));
    form.append("outputFormat", outputFormat ?? "spritesheet");
    const res = await fetch("http://asset-api:3741/assets/from-video", {
      method: "POST",
      body: form,
    });
    return res.json();
  }
}
```

### Surfacing it in the Ariana UI

Beyond the agent tool, I'd add a visible panel in the Ariana dashboard:

- A drag-and-drop zone where users can drop a video file
- Format selector (spritesheet / gif / lottie / webp)
- A live job list showing status + a preview thumbnail when done
- A "Copy path" button that gives the absolute VPS path so agents can reference it

The API already produces everything needed for a preview — the `outputUrl` is a direct link to the spritesheet PNG.

---

## Integration guide for the VideoBGRemover team

This section is for Paulo and the team at videobgremover.com. Here's exactly what this codebase expects from your API, what I've assumed, and where you might want to adjust or extend things.

### What this code assumes about your API

The client lives in `src/lib/videobgremover.ts`. Right now it assumes a shape I designed based on your public site — adjust as needed once the real API shape is confirmed.

**Submit a job:**

```
POST /v1/jobs
Authorization: Bearer <api_key>
Content-Type: multipart/form-data

file: <video file>
output_format: "png_sequence" | "lottie" | "gif" | "webp"
background: "transparent"
```

**Response:**
```json
{ "id": "job_abc123" }
```

**Poll status:**
```
GET /v1/jobs/:id
Authorization: Bearer <api_key>
```

**Response:**
```json
{
  "id": "job_abc123",
  "status": "queued" | "processing" | "done" | "failed",
  "outputUrl": "https://...",
  "error": null
}
```

**Download:** just a `GET` to `outputUrl` with the same `Authorization` header.

If your actual API has different field names, endpoint paths, or auth mechanisms, I only need to update `src/lib/videobgremover.ts` — everything else is isolated from it.

### Webhook support (strongly recommended)

Right now I poll your API every 3 seconds, up to 120 times (6 minutes max). That works but it's not ideal — 120 HTTP requests per job adds up fast at scale.

If you add webhook support, I can switch to push instead of pull. The flow would be:

**Submit with a callback URL:**
```
POST /v1/jobs
...
webhook_url: "http://asset-api:3741/internal/webhook/vbgr"
```

**Your API POSTs when done:**
```
POST http://asset-api:3741/internal/webhook/vbgr
{
  "id": "job_abc123",
  "status": "done",
  "outputUrl": "https://..."
}
```

I'd add that webhook receiver endpoint and replace the polling loop with a wait-for-event mechanism. Faster, cheaper, cleaner.

### Output format for spritesheets

For the `spritesheet` output format, I'm currently requesting `png_sequence` from your API and doing the sheet packing myself with `sharp`. This works fine but if you ever natively output a packed spritesheet + JSON atlas, I can consume that directly and skip the local packing step. The atlas format I need:

```json
{
  "frames": {
    "frame_000.png": { "frame": { "x": 0, "y": 0, "w": 256, "h": 256 } },
    "frame_001.png": { "frame": { "x": 256, "y": 0, "w": 256, "h": 256 } }
  },
  "meta": {
    "size": { "w": 1280, "h": 1024 },
    "image": "spritesheet.png"
  }
}
```

That's standard TexturePacker / Phaser format — if you already output this, tell me and I'll update the client.

### Pricing / metering

Since this runs on the user's VPS and calls your API in bulk, you'll want usage tracked at the API key level. A few things that would help:

**Add a `GET /v1/usage` endpoint:**
```json
{
  "minutesProcessed": 42.5,
  "creditsRemaining": 120.0,
  "plan": "pay-as-you-go"
}
```

I can expose this through a `check_usage` MCP tool so Ariana agents can tell users how many credits they have left before kicking off a big batch job.

**Return remaining credits in job response headers:**
```
X-Credits-Remaining: 87.5
X-Credits-Used: 2.0
```

This lets me surface a low-credit warning in the Ariana UI without a separate API call.

### Suggested API versioning

I've hardcoded `VIDEOBGREMOVER_API_URL=https://api.videobgremover.com/v1` as the default. If you version your API, bump `VIDEOBGREMOVER_API_URL` in `.env.example` and document it here. I'll keep this client in sync.

### If you want to co-ship this

The easiest path for joint distribution is:
1. I publish this as an npm package + Docker image
2. Ariana adds it to their `docker-compose.yml` (see Ariana section above)
3. Your API Dashboard has a "Ariana integration" tab that generates a pre-filled `.env` snippet users can paste

That way the setup is literally: copy `.env` snippet from your dashboard, paste into Ariana's settings, done.

---

## API reference

### `POST /assets/from-video`

Upload a video, get back a `jobId` immediately. Processing happens in the background.

| Field | Type | Required | Description |
|---|---|---|---|
| `file` | File (multipart) | yes | Input video — MP4, MOV, or WEBM |
| `outputFormat` | string | no | `spritesheet` (default), `png_sequence`, `gif`, `webp`, `lottie` |

```bash
curl -X POST http://localhost:3741/assets/from-video \
  -F "file=@knight_walk.mp4" \
  -F "outputFormat=spritesheet"
```

```json
// 202 Accepted
{ "jobId": "f47ac10b-...", "status": "pending" }
```

---

### `POST /assets/from-image`

Remove the background from a static image.

| Field | Type | Required | Description |
|---|---|---|---|
| `file` | File (multipart) | yes | Input image — PNG, JPG, WEBP |

```bash
curl -X POST http://localhost:3741/assets/from-image \
  -F "file=@character.png"
```

---

### `GET /jobs/:id`

Poll job status. Call this every few seconds after submitting.

```bash
curl http://localhost:3741/jobs/f47ac10b-...
```

```json
{
  "id": "f47ac10b-...",
  "status": "done",
  "inputType": "video",
  "outputFormat": "spritesheet",
  "outputUrl": "http://your-vps.com/jobs/f47ac10b-.../files/spritesheet.png",
  "metaUrl": "http://your-vps.com/jobs/f47ac10b-.../files/spritesheet.json",
  "createdAt": "2026-02-24T23:12:00Z",
  "updatedAt": "2026-02-24T23:14:33Z"
}
```

`status` progresses: `pending` → `processing` → `done` or `failed`

---

### `GET /jobs/:id/files/:filename`

Download a processed file directly. The `outputUrl` and `metaUrl` from the job status response point here.

---

## Output formats

| Format | Output files | Game engine |
|---|---|---|
| `spritesheet` | `spritesheet.png` + `spritesheet.json` | Phaser 3, Godot (AtlasTexture), PixiJS |
| `png_sequence` | `frames.zip` | Unity, Aseprite import, any engine |
| `gif` | `output.gif` | Web, quick previews |
| `webp` | `output.webp` | Web games, Godot |
| `lottie` | `output.json` | Web (Lottie player), rive |

### Spritesheet atlas format

The `spritesheet.json` file is compatible with Phaser's `scene.load.atlas()` and Godot's AtlasTexture importer:

```json
{
  "image": "spritesheet.png",
  "frameWidth": 256,
  "frameHeight": 256,
  "frameCount": 24,
  "columns": 5,
  "rows": 5,
  "frames": [
    { "index": 0, "x": 0,   "y": 0, "w": 256, "h": 256 },
    { "index": 1, "x": 256, "y": 0, "w": 256, "h": 256 },
    ...
  ]
}
```

**Phaser usage:**
```javascript
// preload
this.load.image("knight_sheet", "spritesheet.png");
this.load.json("knight_meta", "spritesheet.json");

// create
const meta = this.cache.json.get("knight_meta");
this.anims.create({
  key: "walk",
  frames: Array.from({ length: meta.frameCount }, (_, i) => ({ frame: i })),
  frameRate: 12,
  repeat: -1,
});
```

---

## Dev mode

```bash
# Start local Redis
docker run -d -p 6379:6379 redis:7-alpine

# Terminal 1 — API
npm run dev

# Terminal 2 — Worker
npm run dev:worker

# Terminal 3 — MCP (optional, for testing the Ariana tool integration)
npm run dev:mcp
```

---

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3741` | API listen port |
| `HOST` | `0.0.0.0` | API listen host |
| `REDIS_URL` | `redis://localhost:6379` | Redis connection string |
| `VIDEOBGREMOVER_API_KEY` | — | **Required** — your VideoBGRemover API key |
| `VIDEOBGREMOVER_API_URL` | `https://api.videobgremover.com/v1` | API base URL |
| `STORAGE_PATH` | `./data/assets` | Where processed files are saved on disk |
| `PUBLIC_BASE_URL` | `http://localhost:3741` | Base URL used in generated download links |

---

## License

MIT
