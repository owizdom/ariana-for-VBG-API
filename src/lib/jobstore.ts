/**
 * Thin Redis-backed store for AssetJob metadata.
 * BullMQ handles the queue; this handles the status record the API reads.
 */

import type { AssetJob } from "../types.js";
import { getRedis } from "./redis.js";

const PREFIX = "asset:job:";
const TTL = 60 * 60 * 24 * 7; // 7 days

function key(jobId: string): string {
  return `${PREFIX}${jobId}`;
}

export async function createJob(job: AssetJob): Promise<void> {
  const redis = getRedis();
  await redis.setex(key(job.id), TTL, JSON.stringify(job));
}

export async function getJob(jobId: string): Promise<AssetJob | null> {
  const redis = getRedis();
  const raw = await redis.get(key(jobId));
  if (!raw) return null;
  return JSON.parse(raw) as AssetJob;
}

export async function updateJob(jobId: string, patch: Partial<AssetJob>): Promise<void> {
  const redis = getRedis();
  const existing = await getJob(jobId);
  if (!existing) throw new Error(`Job ${jobId} not found`);

  const updated: AssetJob = {
    ...existing,
    ...patch,
    updatedAt: new Date().toISOString(),
  };

  await redis.setex(key(jobId), TTL, JSON.stringify(updated));
}
