/**
 * Client for the VideoBGRemover API.
 *
 * API access is available on paid plans — contact paul@videobgremover.com
 * or check the API Dashboard at https://videobgremover.com
 *
 * This client assumes a standard REST shape (multipart upload + polling).
 * Adjust endpoint paths if the actual API differs from what's documented.
 */

import type { OutputFormat, VideoBGRemoverJob } from "../types.js";

const API_URL = process.env.VIDEOBGREMOVER_API_URL ?? "https://api.videobgremover.com/v1";
const API_KEY = process.env.VIDEOBGREMOVER_API_KEY ?? "";

// Map our output formats to whatever VideoBGRemover calls them
const FORMAT_MAP: Record<OutputFormat, string> = {
  spritesheet: "png_sequence", // we pack the sequence ourselves
  png_sequence: "png_sequence",
  lottie: "lottie",
  gif: "gif",
  webp: "webp",
};

function headers(): Record<string, string> {
  return {
    Authorization: `Bearer ${API_KEY}`,
  };
}

export async function submitVideo(
  videoBuffer: Buffer,
  filename: string,
  outputFormat: OutputFormat
): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([videoBuffer]), filename);
  form.append("output_format", FORMAT_MAP[outputFormat]);
  form.append("background", "transparent");

  const res = await fetch(`${API_URL}/jobs`, {
    method: "POST",
    headers: headers(),
    body: form,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`VideoBGRemover submit failed (${res.status}): ${text}`);
  }

  const data = (await res.json()) as { id: string };
  return data.id;
}

export async function pollJob(remoteJobId: string): Promise<VideoBGRemoverJob> {
  const res = await fetch(`${API_URL}/jobs/${remoteJobId}`, {
    headers: headers(),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`VideoBGRemover poll failed (${res.status}): ${text}`);
  }

  return (await res.json()) as VideoBGRemoverJob;
}

export async function waitForJob(
  remoteJobId: string,
  intervalMs = 3000,
  maxAttempts = 120
): Promise<VideoBGRemoverJob> {
  for (let i = 0; i < maxAttempts; i++) {
    const job = await pollJob(remoteJobId);

    if (job.status === "done") return job;
    if (job.status === "failed") throw new Error(`Remote job failed: ${job.error}`);

    await new Promise((r) => setTimeout(r, intervalMs));
  }

  throw new Error(`Remote job timed out after ${(maxAttempts * intervalMs) / 1000}s`);
}

export async function downloadResult(url: string): Promise<Buffer> {
  const res = await fetch(url, { headers: headers() });

  if (!res.ok) {
    throw new Error(`Download failed (${res.status}): ${res.statusText}`);
  }

  const ab = await res.arrayBuffer();
  return Buffer.from(ab);
}
