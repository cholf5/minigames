/**
 * Pure helpers for the PWA precache manifest and cache versioning.
 * Used by the build plugin (vite.config.ts) and covered by unit tests.
 */

export const CACHE_PREFIX = 'mini-games-';
export const SERVICE_WORKER_FILE = 'sw.js';
const VERSION_SALT = 'mini-games-precache-v1';

/** Converts a file-system relative path to a URL-safe path relative to the app base. */
export function normalizePrecachePath(input: string): string {
  return input
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/|\/)+/, '')
    .replace(/\/{2,}/g, '/');
}

/**
 * Files that must never enter the precache list: the service worker itself, source maps,
 * and dotfiles (e.g. the public/assets/.gitkeep placeholder copied by Vite).
 */
export function isPrecacheableFile(input: string): boolean {
  const path = normalizePrecachePath(input);
  if (!path) return false;
  if (path === SERVICE_WORKER_FILE) return false;
  if (path.endsWith('.map')) return false;
  return path.split('/').every((segment) => segment.length > 0 && !segment.startsWith('.'));
}

/** Dedupes, normalizes, filters and sorts dist-relative paths into a deterministic precache list. */
export function createPrecacheUrlList(files: Iterable<string>): string[] {
  const unique = new Set<string>();
  for (const file of files) {
    const normalized = normalizePrecachePath(file);
    if (isPrecacheableFile(normalized)) unique.add(normalized);
  }
  return [...unique].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export interface PrecacheEntry {
  url: string;
  hash: string;
}

/** 64-bit FNV-1a hash rendered as 16 hex characters. Deterministic across platforms. */
export function hashString(input: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < input.length; i++) {
    hash ^= BigInt(input.charCodeAt(i));
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, '0');
}

/**
 * Cache version derived from the sorted path + content hash of every precached file.
 * Any content or file-list change produces a new cache name, so stale caches are dropped
 * on activation. Order of `entries` does not affect the result.
 */
export function computeCacheVersion(entries: readonly PrecacheEntry[]): string {
  const normalized = entries
    .map((entry) => ({ url: normalizePrecachePath(entry.url), hash: entry.hash }))
    .sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
  const canonical = [
    VERSION_SALT,
    ...normalized.map((entry) => `${entry.url}\0${entry.hash}`),
  ].join('\n');
  return hashString(canonical).slice(0, 12);
}
