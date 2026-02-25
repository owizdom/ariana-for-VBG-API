/**
 * Packs a sequence of PNG frames (as Buffers) into a single spritesheet image.
 * Also produces a JSON atlas with per-frame coordinates — compatible with
 * Phaser, Godot's AtlasTexture, and most other game engines.
 */

import sharp from "sharp";
import type { SpritesheetMeta } from "../types.js";

export async function packSpritesheet(
  frames: Buffer[],
  columns?: number
): Promise<{ image: Buffer; meta: SpritesheetMeta }> {
  if (frames.length === 0) throw new Error("No frames to pack");

  // Get dimensions from the first frame
  const { width: fw, height: fh } = await sharp(frames[0]).metadata();
  if (!fw || !fh) throw new Error("Could not read frame dimensions");

  const cols = columns ?? Math.ceil(Math.sqrt(frames.length));
  const rows = Math.ceil(frames.length / cols);

  const sheetWidth = cols * fw;
  const sheetHeight = rows * fh;

  // Build composite input array
  const composites: sharp.OverlayOptions[] = frames.map((buf, i) => ({
    input: buf,
    left: (i % cols) * fw,
    top: Math.floor(i / cols) * fh,
  }));

  const image = await sharp({
    create: {
      width: sheetWidth,
      height: sheetHeight,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite(composites)
    .png()
    .toBuffer();

  const meta: SpritesheetMeta = {
    image: "spritesheet.png",
    frameWidth: fw,
    frameHeight: fh,
    frameCount: frames.length,
    columns: cols,
    rows,
    frames: frames.map((_, i) => ({
      index: i,
      x: (i % cols) * fw,
      y: Math.floor(i / cols) * fh,
      w: fw,
      h: fh,
    })),
  };

  return { image, meta };
}

/**
 * Extracts individual PNG frames from a PNG sequence zip or directory listing.
 * Accepts an array of raw PNG buffers already extracted from the zip.
 */
export async function extractFrames(pngBuffers: Buffer[]): Promise<Buffer[]> {
  // Validate + normalise each frame through sharp (ensure RGBA PNG)
  return Promise.all(
    pngBuffers.map((buf) =>
      sharp(buf)
        .ensureAlpha()
        .png()
        .toBuffer()
    )
  );
}
