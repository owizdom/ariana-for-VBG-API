import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { randomUUID } from "crypto";
import path from "path";
import { createJob } from "../lib/jobstore.js";
import { saveFile } from "../lib/storage.js";
import { getQueue } from "../queue/queue.js";
import type { AssetJob, OutputFormat } from "../types.js";

export const assetsRouter = new Hono();

const submitSchema = z.object({
  outputFormat: z
    .enum(["spritesheet", "png_sequence", "lottie", "gif", "webp"])
    .default("spritesheet"),
});

async function enqueueAsset(
  fileBuffer: Buffer,
  originalFilename: string,
  outputFormat: OutputFormat,
  inputType: "video" | "image"
): Promise<AssetJob> {
  const jobId = randomUUID();
  const ext = path.extname(originalFilename) || ".mp4";
  const savedPath = await saveFile(jobId, `input${ext}`, fileBuffer);

  const now = new Date().toISOString();
  const job: AssetJob = {
    id: jobId,
    status: "pending",
    inputType,
    outputFormat,
    createdAt: now,
    updatedAt: now,
  };

  await createJob(job);

  await getQueue().add("process", {
    jobId,
    inputPath: savedPath,
    outputFormat,
  });

  return job;
}

// POST /assets/from-video
assetsRouter.post("/from-video", async (c) => {
  const body = await c.req.parseBody();
  const file = body["file"];

  if (!file || typeof file === "string") {
    return c.json({ error: "Missing file upload (field: file)" }, 400);
  }

  const outputFormat = (body["outputFormat"] as OutputFormat | undefined) ?? "spritesheet";
  const validFormats: OutputFormat[] = ["spritesheet", "png_sequence", "lottie", "gif", "webp"];
  if (!validFormats.includes(outputFormat)) {
    return c.json({ error: `Invalid outputFormat. Must be one of: ${validFormats.join(", ")}` }, 400);
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const job = await enqueueAsset(buffer, file.name, outputFormat, "video");

  return c.json({ jobId: job.id, status: job.status }, 202);
});

// POST /assets/from-image
assetsRouter.post("/from-image", async (c) => {
  const body = await c.req.parseBody();
  const file = body["file"];

  if (!file || typeof file === "string") {
    return c.json({ error: "Missing file upload (field: file)" }, 400);
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const job = await enqueueAsset(buffer, file.name, "png_sequence", "image");

  return c.json({ jobId: job.id, status: job.status }, 202);
});
