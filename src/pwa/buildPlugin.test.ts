import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { generateServiceWorker } from './buildPlugin';

function readJsonConst(source: string, name: string): unknown {
  const marker = `const ${name} = `;
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`Missing ${name}`);
  const valueStart = start + marker.length;
  const end = source.indexOf(';\n', valueStart);
  return JSON.parse(source.slice(valueStart, end));
}

const tempDirs: string[] = [];
async function createDist(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'mini-games-pwa-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('generateServiceWorker', () => {
  it('precaches all built assets and excludes sw.js, maps and dotfiles', async () => {
    const dist = await createDist();
    await mkdir(join(dist, 'assets'), { recursive: true });
    await mkdir(join(dist, 'icons'), { recursive: true });
    await writeFile(join(dist, 'index.html'), '<!doctype html><title>App</title>');
    await writeFile(join(dist, 'manifest.webmanifest'), '{"name":"App"}');
    await writeFile(join(dist, 'favicon.svg'), '<svg/>');
    await writeFile(join(dist, 'icons', 'icon-192.png'), Buffer.from([1, 2, 3]));
    await writeFile(join(dist, 'assets', 'index-abc.js'), 'console.log(1);');
    await writeFile(join(dist, 'assets', 'snake-def.js'), 'export default 1;');
    await writeFile(join(dist, 'assets', 'index-abc.js.map'), '{}');
    await writeFile(join(dist, 'assets', '.gitkeep'), '');
    await writeFile(join(dist, 'sw.js'), '// previous build');

    const result = await generateServiceWorker(dist);
    const source = await readFile(join(dist, 'sw.js'), 'utf8');
    const urls = readJsonConst(source, 'PRECACHE_URLS') as string[];
    const version = readJsonConst(source, 'VERSION') as string;

    expect(urls).toEqual([
      'assets/index-abc.js',
      'assets/snake-def.js',
      'favicon.svg',
      'icons/icon-192.png',
      'index.html',
      'manifest.webmanifest',
    ]);
    expect(version).toBe(result.version);
    expect(version).toMatch(/^[0-9a-f]{12}$/);
    expect(urls).not.toContain('sw.js');
    expect(urls).not.toContain('assets/index-abc.js.map');
    expect(urls).not.toContain('.gitkeep');
    expect(source).toContain(`const PRECACHE_CACHE = "mini-games-precache-${version}";`);
    expect(source).toContain(`const RUNTIME_CACHE = "mini-games-runtime-${version}";`);
  });

  it('keeps the same version for identical content and changes it when an asset changes', async () => {
    const dist = await createDist();
    await writeFile(join(dist, 'index.html'), '<!doctype html>v1');
    await writeFile(join(dist, 'app.js'), 'console.log("v1");');

    const first = await generateServiceWorker(dist);
    const second = await generateServiceWorker(dist);
    expect(second.version).toBe(first.version);

    await writeFile(join(dist, 'app.js'), 'console.log("v2");');
    const third = await generateServiceWorker(dist);
    expect(third.version).not.toBe(first.version);

    const source = await readFile(join(dist, 'sw.js'), 'utf8');
    expect(readJsonConst(source, 'VERSION')).toBe(third.version);
    expect(readJsonConst(source, 'PRECACHE_URLS')).toEqual(['app.js', 'index.html']);
  });
});
