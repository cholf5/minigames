import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import type { Plugin } from 'vite';
import {
  SERVICE_WORKER_FILE,
  computeCacheVersion,
  createPrecacheUrlList,
  isPrecacheableFile,
  normalizePrecachePath,
  type PrecacheEntry,
} from './precache';
import { buildServiceWorkerSource } from './swSource';

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(fullPath)));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

/**
 * Scans a built dist directory, hashes every precacheable file and writes dist/sw.js with a
 * content-derived cache version and precache manifest. Exported for unit testing.
 */
export async function generateServiceWorker(
  distDir: string,
): Promise<{ version: string; urls: string[] }> {
  const root = resolve(distDir);
  const absoluteFiles = await listFiles(root);
  const relativeFiles = absoluteFiles
    .map((file) => normalizePrecachePath(relative(root, file).split(sep).join('/')))
    .filter(isPrecacheableFile);

  const entries: PrecacheEntry[] = [];
  for (const relPath of relativeFiles) {
    const content = await readFile(join(root, relPath));
    entries.push({
      url: relPath,
      hash: createHash('sha256').update(content).digest('hex'),
    });
  }

  const urls = createPrecacheUrlList(entries.map((entry) => entry.url));
  const version = computeCacheVersion(entries);
  const source = buildServiceWorkerSource({ version, precacheUrls: urls });
  await writeFile(join(root, SERVICE_WORKER_FILE), source, 'utf8');
  return { version, urls };
}

/** Vite build plugin that emits sw.js after all assets (including public/ files) are in dist. */
export function pwaPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'mini-games-pwa',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      await generateServiceWorker(outDir);
    },
  };
}
