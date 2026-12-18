import fs from "node:fs";
import path from "node:path";
import OSS from "ali-oss";
import { config } from "./config";

let client: OSS | null = null;

function getClient(): OSS {
  if (!client) {
    if (!config.oss.accessKeyId || !config.oss.accessKeySecret || !config.oss.bucket) {
      throw new Error("OSS storage is selected but OSS credentials/bucket are missing");
    }
    client = new OSS({
      region: config.oss.region,
      endpoint: config.oss.endpoint || undefined,
      bucket: config.oss.bucket,
      accessKeyId: config.oss.accessKeyId,
      accessKeySecret: config.oss.accessKeySecret,
      secure: true,
    });
  }
  return client;
}

export interface UploadedImage {
  ext: string;
  mime: string;
}

/** Detect real image type from magic bytes. SVG and arbitrary files are not accepted. */
export function sniffImage(buf: Buffer): UploadedImage | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: "png", mime: "image/png" };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg" };
  }
  if (buf.length >= 6) {
    const sig = buf.subarray(0, 6).toString("ascii");
    if (sig === "GIF87a" || sig === "GIF89a") return { ext: "gif", mime: "image/gif" };
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return { ext: "webp", mime: "image/webp" };
  }
  return null;
}

export function newAssetKey(ext: string): string {
  const d = new Date();
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  return `assets/${y}/${m}/${rand}.${ext}`;
}

export async function putObject(key: string, data: Buffer, mime: string): Promise<void> {
  if (config.storageDriver === "oss") {
    await getClient().put(key, data, {
      mime,
      headers: { "Cache-Control": "public, max-age=31536000, immutable" },
    });
    return;
  }
  const dest = path.join(config.uploadsDir, key);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await fs.promises.writeFile(dest, data);
}

export function signedObjectUrl(key: string, expiresSeconds = 300): string {
  if (config.storageDriver === "oss") {
    return getClient().signatureUrl(key, { expires: expiresSeconds });
  }
  // Local driver is served by the asset route itself; never used as a redirect target.
  return "";
}

export function readLocalObject(key: string): Buffer | null {
  const dest = path.join(config.uploadsDir, key);
  if (!dest.startsWith(config.uploadsDir)) return null;
  try {
    return fs.readFileSync(dest);
  } catch {
    return null;
  }
}

/** Read bytes directly from the configured storage backend (used for same-origin export inlining). */
export async function readObject(key: string): Promise<Buffer | null> {
  if (config.storageDriver === "oss") {
    try {
      const result: any = await getClient().get(key);
      const content = result?.content;
      if (Buffer.isBuffer(content)) return content;
      if (content instanceof Uint8Array) return Buffer.from(content);
      return content ? Buffer.from(content) : null;
    } catch {
      return null;
    }
  }
  return readLocalObject(key);
}

export async function deleteObject(key: string): Promise<void> {
  if (config.storageDriver === "oss") {
    try {
      await getClient().delete(key);
    } catch {
      /* best-effort cleanup */
    }
    return;
  }
  try {
    fs.unlinkSync(path.join(config.uploadsDir, key));
  } catch {
    /* best-effort cleanup */
  }
}
