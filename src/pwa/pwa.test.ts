import { describe, expect, it } from 'vitest';
import {
  CACHE_PREFIX,
  computeCacheVersion,
  createPrecacheUrlList,
  hashString,
  isPrecacheableFile,
  normalizePrecachePath,
} from './precache';
import {
  buildServiceWorkerSource,
  collectStaleCaches,
  precacheCacheName,
  runtimeCacheName,
} from './swSource';

describe('precache helpers', () => {
  it('normalizes relative paths', () => {
    expect(normalizePrecachePath('./assets\\index.js')).toBe('assets/index.js');
    expect(normalizePrecachePath('/assets//index.js')).toBe('assets/index.js');
    expect(normalizePrecachePath('index.html')).toBe('index.html');
  });

  it('filters out the service worker, source maps and dotfiles', () => {
    expect(isPrecacheableFile('sw.js')).toBe(false);
    expect(isPrecacheableFile('./sw.js')).toBe(false);
    expect(isPrecacheableFile('assets/index.js.map')).toBe(false);
    expect(isPrecacheableFile('assets/.gitkeep')).toBe(false);
    expect(isPrecacheableFile('.nojekyll')).toBe(false);
    expect(isPrecacheableFile('')).toBe(false);
    expect(isPrecacheableFile('index.html')).toBe(true);
    expect(isPrecacheableFile('assets/index-abc.js')).toBe(true);
    expect(isPrecacheableFile('icons/icon-192.png')).toBe(true);
  });

  it('dedupes, filters and sorts the precache list deterministically', () => {
    const urls = createPrecacheUrlList([
      'favicon.svg',
      'assets/index.js',
      './index.html',
      'index.html',
      'sw.js',
      'assets/.gitkeep',
      'assets/index.js.map',
      'manifest.webmanifest',
    ]);
    expect(urls).toEqual(['assets/index.js', 'favicon.svg', 'index.html', 'manifest.webmanifest']);
    expect(createPrecacheUrlList([...urls].reverse())).toEqual(urls);
  });

  it('hashes strings deterministically to 16 hex chars', () => {
    expect(hashString('hello')).toBe(hashString('hello'));
    expect(hashString('hello')).toMatch(/^[0-9a-f]{16}$/);
    expect(hashString('hello')).not.toBe(hashString('hellp'));
  });

  it('computes a stable cache version from sorted entries', () => {
    const entries = [
      { url: 'asset-a.js', hash: 'aaa' },
      { url: 'index.html', hash: 'bbb' },
    ];
    const version = computeCacheVersion(entries);
    expect(version).toMatch(/^[0-9a-f]{12}$/);
    expect(computeCacheVersion([...entries].reverse())).toBe(version);
    expect(computeCacheVersion([{ url: 'asset-a.js', hash: 'changed' }, entries[1]])).not.toBe(
      version,
    );
    expect(computeCacheVersion([{ url: 'asset-b.js', hash: 'aaa' }, entries[1]])).not.toBe(version);
  });

  it('names caches by version and lists only stale managed caches', () => {
    expect(CACHE_PREFIX).toBe('mini-games-');
    expect(precacheCacheName('abc123')).toBe('mini-games-precache-abc123');
    expect(runtimeCacheName('abc123')).toBe('mini-games-runtime-abc123');
    expect(
      collectStaleCaches(
        [
          'mini-games-precache-old',
          'mini-games-runtime-old',
          'mini-games-precache-new',
          'mini-games-runtime-new',
          'other-app-cache',
          'mini-games-theme-legacy',
        ],
        'new',
      ),
    ).toEqual(['mini-games-precache-old', 'mini-games-runtime-old', 'mini-games-theme-legacy']);
    expect(collectStaleCaches([precacheCacheName('new'), runtimeCacheName('new')], 'new')).toEqual(
      [],
    );
  });

  it('builds a service worker source containing the manifest and strategies', () => {
    const source = buildServiceWorkerSource({
      version: 'abc123def456',
      precacheUrls: ['index.html', 'assets/chunk.js', './sw.js', 'assets/.gitkeep'],
    });
    expect(source).toContain('const VERSION = "abc123def456";');
    expect(source).toContain('const PRECACHE_URLS = ["assets/chunk.js","index.html"];');
    expect(source).toContain('const PRECACHE_CACHE = "mini-games-precache-abc123def456";');
    expect(source).toContain('const RUNTIME_CACHE = "mini-games-runtime-abc123def456";');
    expect(source).not.toContain('.gitkeep');
    expect(source).toContain("self.addEventListener('install'");
    expect(source).toContain("self.addEventListener('activate'");
    expect(source).toContain("self.addEventListener('fetch'");
    expect(source).toContain('self.skipWaiting()');
    expect(source).toContain('self.clients.claim()');
    expect(source).toContain('caches.delete(key)');
    expect(source).toContain("request.method !== 'GET'");
    expect(source).toContain('url.origin !== self.location.origin');
    expect(source).toContain("request.mode === 'navigate'");
    expect(source).toContain('cachedAppShell()');
    expect(source).toContain('PRECACHE_SET.has(url.href)');
  });

  it('rejects invalid versions', () => {
    expect(() => buildServiceWorkerSource({ version: '', precacheUrls: [] })).toThrow();
    expect(() => buildServiceWorkerSource({ version: 'bad version"', precacheUrls: [] })).toThrow();
  });
});
