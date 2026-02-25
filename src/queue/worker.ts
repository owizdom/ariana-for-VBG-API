import "dotenv/config";
import path from "path";
import JSZip from "jszip"; // or handle zip extraction differently
import { Worker } from "bullmq";
import { getRedis } from "../lib/redis.js";
import { updateJob } from "../lib/jobstore.js";
import { submitVideo, waitForJob, downloadResult } from "../lib/videobgremover.js";
import { packSpritesheet, extractFrames } from "../lib/spritesheet.js";
import { saveFile, readFile, publicUrl } from "../lib/storage.js";
import { QUEUE_NAME } from "./queue.js";
import type { ProcessVideoJobData } from "../types.js";

const worker = new Worker<ProcessVideoJobData>(
  QUEUE_NAME,
  async (job) => {
    const { jobId, inputPath, outputFormat } = job.data;

    await updateJob(jobId, { status: "processing" });

    // 1. Read the uploaded input file
    const inputBuffer = await readFile(inputPath);
    const filename = path.basename(inputPath);

    // 2. Submit to VideoBGRemover
    const remoteId = await submitVideo(inputBuffer, filename, outputFormat);

    // 3. Wait for remote processing to complete
    const remoteJob = await waitForJob(remoteId);
    if (!remoteJob.outputUrl) throw new Error("Remote job completed but no outputUrl");

    // 4. Download the result
    const resultBuffer = await downloadResult(remoteJob.outputUrl);

    let outputUrl: string;
    let metaUrl: string | undefined;

    if (outputFormat === "spritesheet") {
      // Result is a zip of PNG frames — unpack and pack into spritesheet
      const zip = await JSZip.loadAsync(resultBuffer);
      const pngFiles = Object.keys(zip.files)
        .filter((n) => n.endsWith(".png"))
        .sort();

      const rawFrames = await Promise.all(
        pngFiles.map((name) => zip.files[name].async("nodebuffer"))
      );

      const frames = await extractFrames(rawFrames);
      const { image, meta } = await packSpritesheet(frames);

      const sheetPath = await saveFile(jobId, "spritesheet.png", image);
      const metaPath = await saveFile(jobId, "spritesheet.json", Buffer.from(JSON.stringify(meta, null, 2)));

      outputUrl = publicUrl(jobId, "spritesheet.png");
      metaUrl = publicUrl(jobId, "spritesheet.json");

      void sheetPath; // stored, URL returned above
      void metaPath;
    } else if (outputFormat === "png_sequence") {
      // Save the zip as-is
      await saveFile(jobId, "frames.zip", resultBuffer);
      outputUrl = publicUrl(jobId, "frames.zip");
    } else {
      // gif / webp / lottie — single file
      const ext = outputFormat === "lottie" ? "json" : outputFormat;
      const outFilename = `output.${ext}`;
      await saveFile(jobId, outFilename, resultBuffer);
      outputUrl = publicUrl(jobId, outFilename);
    }

    await updateJob(jobId, { status: "done", outputUrl, metaUrl });
  },
  {
    connection: getRedis(),
    concurrency: 3,
  }
);

worker.on("failed", async (job, err) => {
  if (job) {
    await updateJob(job.data.jobId, {
      status: "failed",
      error: err.message,
    }).catch(() => {});
  }
  console.error(`[worker] job ${job?.id} failed:`, err.message);
});

worker.on("completed", (job) => {
  console.log(`[worker] job ${job.id} done`);
});

console.log("[worker] asset-processing worker started");
