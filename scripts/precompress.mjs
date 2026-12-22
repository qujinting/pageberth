// Build-time precompression for self-hosted static assets.
// Produces deterministic .br and .gz siblings next to text assets in dist/ so that
// @fastify/static (and Nginx gzip_static) can serve them without runtime CPU cost.
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants as zlibConstants, gzip } from "node:zlib";

const brotli = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

const root = path.resolve(process.cwd(), "dist");
const COMPRESSIBLE = new Set([".html", ".js", ".mjs", ".css", ".json", ".svg", ".xml", ".txt"]);
const MIN_BYTES = 1024;
const CONCURRENCY = 4;

async function collect(dir, out = []) {
  for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await collect(full, out);
    else if (entry.isFile() && COMPRESSIBLE.has(path.extname(entry.name).toLowerCase())) out.push(full);
  }
  return out;
}

async function main() {
  if (!fs.existsSync(root)) throw new Error(`precompress: ${root} does not exist; run vite build first`);
  const files = (await collect(root)).sort();
  const stats = { files: 0, skipped: 0, raw: 0, gzip: 0, brotli: 0, gzipFiles: 0, brotliFiles: 0 };
  let cursor = 0;
  async function worker() {
    for (;;) {
      const index = cursor++;
      if (index >= files.length) return;
      const file = files[index];
      const input = await fsp.readFile(file);
      if (input.length < MIN_BYTES) {
        stats.skipped += 1;
        continue;
      }
      const [gz, br] = await Promise.all([
        gzipAsync(input, { level: 9 }),
        brotli(input, {
          params: {
            [zlibConstants.BROTLI_PARAM_QUALITY]: 11,
            [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
            [zlibConstants.BROTLI_PARAM_SIZE_HINT]: input.length,
          },
        }),
      ]);
      stats.files += 1;
      stats.raw += input.length;
      const gzPath = `${file}.gz`;
      const brPath = `${file}.br`;
      if (gz.length < input.length) {
        await fsp.writeFile(gzPath, gz);
        stats.gzip += gz.length;
        stats.gzipFiles += 1;
      } else {
        await fsp.rm(gzPath, { force: true });
      }
      if (br.length < input.length) {
        await fsp.writeFile(brPath, br);
        stats.brotli += br.length;
        stats.brotliFiles += 1;
      } else {
        await fsp.rm(brPath, { force: true });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, files.length || 1) }, () => worker()));
  const pct = (size) => (stats.raw > 0 ? Math.round((1 - size / stats.raw) * 100) : 0);
  console.log(
    `[precompress] ${stats.files} files (${stats.skipped} below ${MIN_BYTES}B): gzip ${stats.gzipFiles} files ${(stats.gzip / 1024).toFixed(0)} KB (-${pct(stats.gzip)}%), brotli ${stats.brotliFiles} files ${(stats.brotli / 1024).toFixed(0)} KB (-${pct(stats.brotli)}%) from ${(stats.raw / 1024).toFixed(0)} KB`,
  );
}

main().catch((err) => {
  console.error("[precompress] failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
