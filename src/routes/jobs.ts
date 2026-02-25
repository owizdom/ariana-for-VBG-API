import { Hono } from "hono";
import fs from "fs";
import path from "path";
import { getJob } from "../lib/jobstore.js";
import { jobDir } from "../lib/storage.js";

export const jobsRouter = new Hono();

// GET /jobs/:id
jobsRouter.get("/:id", async (c) => {
  const job = await getJob(c.req.param("id"));
  if (!job) return c.json({ error: "Job not found" }, 404);
  return c.json(job);
});

// GET /jobs/:id/files/:filename — serve stored asset files
jobsRouter.get("/:id/files/:filename", async (c) => {
  const { id, filename } = c.req.param();

  // Prevent path traversal
  const safe = path.basename(filename);
  const filePath = path.join(jobDir(id), safe);

  if (!fs.existsSync(filePath)) {
    return c.json({ error: "File not found" }, 404);
  }

  const ext = path.extname(safe).toLowerCase();
  const contentTypes: Record<string, string> = {
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".json": "application/json",
    ".zip": "application/zip",
  };

  const contentType = contentTypes[ext] ?? "application/octet-stream";
  const fileBuffer = fs.readFileSync(filePath);

  return new Response(fileBuffer, {
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `inline; filename="${safe}"`,
    },
  });
});
