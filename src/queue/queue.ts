import { Queue } from "bullmq";
import { getRedis } from "../lib/redis.js";
import type { ProcessVideoJobData } from "../types.js";

export const QUEUE_NAME = "asset-processing";

let _queue: Queue<ProcessVideoJobData> | null = null;

export function getQueue(): Queue<ProcessVideoJobData> {
  if (!_queue) {
    _queue = new Queue<ProcessVideoJobData>(QUEUE_NAME, {
      connection: getRedis(),
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: "exponential", delay: 5000 },
        removeOnComplete: { count: 100 },
        removeOnFail: { count: 50 },
      },
    });
  }
  return _queue;
}
