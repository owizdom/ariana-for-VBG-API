import "dotenv/config";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { logger } from "hono/logger";
import { cors } from "hono/cors";
import { assetsRouter } from "./routes/assets.js";
import { jobsRouter } from "./routes/jobs.js";

const app = new Hono();

app.use("*", logger());
app.use("*", cors());

app.get("/health", (c) => c.json({ ok: true, service: "ariana-asset-api" }));

app.route("/assets", assetsRouter);
app.route("/jobs", jobsRouter);

app.notFound((c) => c.json({ error: "Not found" }, 404));

const port = Number(process.env.PORT ?? 3741);
const host = process.env.HOST ?? "0.0.0.0";

serve({ fetch: app.fetch, port, hostname: host }, () => {
  console.log(`[api] ariana-asset-api listening on http://${host}:${port}`);
});
