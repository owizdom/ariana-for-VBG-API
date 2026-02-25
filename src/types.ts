export type OutputFormat = "spritesheet" | "png_sequence" | "lottie" | "gif" | "webp";

export type JobStatus = "pending" | "processing" | "done" | "failed";

export interface AssetJob {
  id: string;
  status: JobStatus;
  inputType: "video" | "image";
  outputFormat: OutputFormat;
  frameCount?: number;
  frameWidth?: number;
  frameHeight?: number;
  createdAt: string;
  updatedAt: string;
  error?: string;
  outputUrl?: string;
  metaUrl?: string; // JSON atlas for spritesheets
}

export interface SpritesheetMeta {
  image: string;
  frameWidth: number;
  frameHeight: number;
  frameCount: number;
  columns: number;
  rows: number;
  frames: Array<{
    index: number;
    x: number;
    y: number;
    w: number;
    h: number;
  }>;
}

export interface ProcessVideoJobData {
  jobId: string;
  inputPath: string;
  outputFormat: OutputFormat;
  frameCount?: number;
}

export interface VideoBGRemoverJob {
  id: string;
  status: "queued" | "processing" | "done" | "failed";
  outputUrl?: string;
  error?: string;
}
