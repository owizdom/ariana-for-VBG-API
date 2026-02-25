import fs from "fs/promises";
import path from "path";

const BASE = process.env.STORAGE_PATH ?? "./data/assets";
const PUBLIC_BASE = process.env.PUBLIC_BASE_URL ?? "http://localhost:3741";

export async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

export function jobDir(jobId: string): string {
  return path.join(BASE, jobId);
}

export async function initJobDir(jobId: string): Promise<string> {
  const dir = jobDir(jobId);
  await ensureDir(dir);
  return dir;
}

export async function saveFile(jobId: string, filename: string, data: Buffer): Promise<string> {
  const dir = await initJobDir(jobId);
  const filePath = path.join(dir, filename);
  await fs.writeFile(filePath, data);
  return filePath;
}

export async function readFile(filePath: string): Promise<Buffer> {
  return fs.readFile(filePath);
}

export async function listFiles(jobId: string): Promise<string[]> {
  const dir = jobDir(jobId);
  try {
    return await fs.readdir(dir);
  } catch {
    return [];
  }
}

export function publicUrl(jobId: string, filename: string): string {
  return `${PUBLIC_BASE}/jobs/${jobId}/files/${filename}`;
}

export async function cleanJobDir(jobId: string): Promise<void> {
  const dir = jobDir(jobId);
  await fs.rm(dir, { recursive: true, force: true });
}
