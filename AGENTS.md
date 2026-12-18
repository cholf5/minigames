# AGENTS.md — Mini Games Collection

Open-source HTML5 mini-game portal: React lobby + independently maintained games, fully static, deployed to GitHub Pages.

## Communication

- Reply to the user in Chinese (中文) unless they write in another language.
- Be concise: no preamble, no postamble, no restating the question.
- Prefer bullets and short sentences; explain reasoning only when non-obvious.

## Build / run / test

```bash
pnpm install
pnpm dev          # Vite dev server at http://localhost:5173/mini-games/
pnpm test         # Vitest (unit tests, node environment)
pnpm lint         # ESLint
pnpm typecheck    # tsc --noEmit
pnpm build        # tsc --noEmit && vite build -> dist/
pnpm preview      # serve dist/ locally
pnpm format       # Prettier write
pnpm new:game <id> # scaffold a game folder + register it
pnpm run doctor   # static health check for every game
```

pnpm 10 must run esbuild's postinstall; `pnpm.onlyBuiltDependencies` in `package.json` allows it. Do not remove.

`pnpm doctor` is pnpm's own built-in diagnostic command and takes precedence over package scripts; this project's game check is therefore `pnpm run doctor` (the `doctor` script in `package.json`).

## Solution shape

- `src/main.tsx` — React entry, applies saved theme.
- `src/app/` — `App.tsx`, `router.tsx` (HashRouter: `#/`, `#/games/:gameId`, `#/achievements`), `layout/` (`AppLayout`, `NavBar`), `theme.tsx` (ThemeProvider: system/light/dark), `useFavorites.ts`.
- `src/core/` — platform: `GameModule.ts` (contracts), `GameRegistry.ts`, `GameManager.ts`, `Storage.ts`, `RecentPlays.ts`, `Favorites.ts`, `Settings.ts`, `Sound.ts` + `sound/cues.ts` (procedural Web Audio sound engine and cue catalogue), `Achievements.ts` + `achievements/` (definitions, event types, shared icon geometry), `share/` (pure share-card data, Canvas renderer, PNG/Web Share export), `time.ts`.
- `src/games/` — one folder per game + `registry.ts` (auto-discovered catalogue) + `discoverGames.ts` (pure assembly/validation) + `categories.ts` (category metadata). The current catalogue (ids, categories, implementation types) is indexed in `docs/GAMES.md`.
- `src/pages/` — `LobbyPage` (search, category + favorites filter, featured, recent), `GamePage` (stage, toolbar, info, fullscreen, recent recording + `achievements.recordPlay`), `AchievementsPage`, `NotFoundPage`.
- `src/components/` — `GameCard`, `GameStage`, `GameToolbar`, `GameInfo`, `GameCover`, `CategoryTags`, `FavoriteButton`, `SettingsDialog`, `ShareCardDialog`, `AchievementCard`, `AchievementIcon`, `AchievementToasts`, `icons`.
- `src/pwa/` — PWA support: `precache.ts` (precache path filtering + content-derived cache version hash), `swSource.ts` (generated service worker + cache naming), `buildPlugin.ts` (Vite build plugin emitting `dist/sw.js`), `register.ts` (production-only registration).
- `src/styles/index.css` — Tailwind v4 tokens (`bg-bg`, `surface`, `border`, `fg`, `muted`, `accent`, `accent-2`) + per-game CSS classes.
- `public/` — favicon, `manifest.webmanifest`, generated PNG icons in `public/icons/`, static assets. `scripts/generate-icons.mjs` — pure-Node icon generator (`pnpm icons`); `scripts/new-game.mjs` + `scripts/lib/new-game/` — game scaffold; `scripts/doctor.mjs` + `scripts/lib/doctor.mjs` — game health check. `.github/workflows/deploy.yml` — GitHub Pages pipeline. `docs/GAMES.md` — game catalogue index (ids, categories, implementation types); `docs/ROADMAP.md` — roadmap and GitHub Issues tracking; `docs/QA.md` — QA report and manual checklist.

## Contracts

```ts
// src/core/GameModule.ts
interface GameModule {
  mount(container: HTMLElement): void | Promise<void>;
  pause?(): void; // implement BOTH pause and resume to enable the toolbar pause button
  resume?(): void;
  unmount(): void | Promise<void>;
}
interface GameMetadata {
  id: string;
  name: string;
  description: string;
  category: string[];
  thumbnail: string;
  controls: string[];
  featured?: boolean;
}
```

- Each `src/games/<id>/` has `metadata.ts` (imports its own `cover.svg`), an entry `index.ts` exporting `metadata` and `createGame: GameFactory`, and the implementation (`Game.ts`/`*.tsx`/engine).
- **A game folder is the registration.** `src/games/registry.ts` uses `import.meta.glob('./*/metadata.ts', { eager: true })` for metadata and a lazy `import.meta.glob('./*/index.ts')` for `createGame`. The lobby bundle only contains metadata and never game implementations or Phaser; every game stays its own lazy chunk. `src/games/discoverGames.ts` validates ids and builds sorted entries; `metadata.test.ts` walks the same globs, so adding a folder requires no shared-file edits.
- **Never hardcode categories in UI.** Read `CATEGORIES` / `getCategory` from `src/games/categories.ts`.

## Lifecycle (owned by `GameManager`)

1. `GamePage` effect calls `manager.start(id, hostEl)`; cleanup calls `manager.stop()`.
2. `start` tears down any previous game, sets `loading`, dynamically loads, calls `mount`, sets `running`.
3. `pause()`/`resume()` delegate to the module; the toolbar hides pause unless `canPause`.
4. Exit flow: pause (if running and supported) → `unmount` → every listener, timer, RAF loop, Phaser game, React root and DOM node created by the module must be released. `unmount` must be safe to call once.
5. Only one game may run at a time; `start`/`stop` use a token so stale async work is ignored.
6. `GamePage` auto-pauses pausable games on `visibilitychange` (hidden). Game modules must still clamp frame deltas.
7. Restart = unmount + fresh instance via `manager.restart()`.

## Storage

- Use `import { storage } from '../../core/Storage'`; `const store = storage.game('<gameId>')` → keys `mini-games:<gameId>:<key>` (e.g. `mini-games:snake:high-score`).
- Platform keys: `mini-games:recent-plays`, `mini-games:favorites`, `mini-games:settings` (`{ theme: 'system' | 'light' | 'dark'; soundEnabled: boolean; volume: number }`, volume clamped 0–1 with defaults `soundEnabled: true`, `volume: 0.7`; partial/legacy `{ theme }` data is backfilled with defaults; legacy `mini-games:theme` is migrated when settings is absent), `mini-games:achievements` (`{ unlocked: Record<id, timestamp>, stats: { totalPlays, playedGameIds } }`).
- `SettingsStore` exposes `get()`, `getSnapshot()` and `subscribe(listener)` (stable method references, snapshot reference changes only when settings change; `reset()` restores defaults and notifies) — use with `useSyncExternalStore` for settings UI.
- `store.get(key, fallback)`, `store.set(key, value)`, `store.remove(key)` are JSON-based and never throw (missing/corrupt/unavailable storage returns the fallback).
- `storage.clearAll()` removes every key with the `mini-games:` prefix (settings center reset); it never touches other apps' keys.
- Recent plays use `recentPlays.record(id)` — deduped, newest first, max 10.
- Achievements: `achievements` singleton (`src/core/Achievements.ts`) assesses platform achievements on `recordPlay(gameId)` (called by `GamePage` when a game starts running) and on favorites changes. Settings clear calls `achievements.reset()`, which also clears toasts.
- Games report milestones with `import { achievements } from '../../core'; achievements.reportGameEvent(event)` using the typed `GameEvent` union in `src/core/achievements/types.ts` (validated at runtime; unknown/malformed events are ignored). Thresholds and matching live in `src/core/achievements/definitions.ts`; adding an achievement = add a definition + icon key + its geometry in `src/core/achievements/icons.ts` (rendered by `AchievementIcon.tsx` and the share-card canvas) + matcher, with tests. **A new game does not need a dedicated milestone**: platform achievements (distinct-game / play-count / favorites tiers, 全能选手 / 博览群书 and the six category-collection achievements) are computed from the auto-discovered registry and play stats, and every registered game is automatically covered by at least one category collection. Adding a game milestone is an optional platform change in shared files.
- Milestone trigger mapping lives in pure `src/games/milestoneEvents.ts` (wired in each game's UI/Game layer, not inside pure `engine.ts` modules) and is unit-tested in `src/games/milestoneEvents.test.ts`.

## Sound (global SFX)

- Core: `src/core/Sound.ts` (`SoundEngine`, singleton `sound`) + `src/core/sound/cues.ts` (`SOUND_CUES`, `SOUND_CUE_IDS`, `isSoundCueId`, `cueDuration`; 16 original cues: `click`, `select`, `move`, `tick`, `score`, `hit`, `bounce`, `flip`, `match`, `error`, `clear`, `powerup`, `shoot`, `wave`, `win`, `lose`). Everything is synthesized live with the Web Audio API (oscillators, gain envelopes, filtered deterministic noise) — never add audio files, fonts, CDNs or audio dependencies.
- Games must only call `import { sound } from '../../core'; sound.play('<cueId>')` from UI/game layers (not pure `engine.ts` modules). **Do not create your own `AudioContext`**, load audio files, or read `mini-games:settings` for sound. `play()` is a safe no-op in Node/unsupported environments and when muted. Pure event→cue helper mappings live in `src/games/soundCues.ts` with tests; the 19 v1.x games are wired there. **New games use the 16 global cues directly from their own game layer and keep any local event→cue mapping inside `src/games/<id>/`** — no edit to the shared `soundCues.ts` is needed for a new game.
- The engine lazily creates one shared `AudioContext` on the first user gesture (`AppLayout` listens once for `pointerdown`/`keydown` and calls `sound.unlock()`); `play()` also resumes it. Respect autoplay policy: never construct `AudioContext` at module load.
- Live settings: `soundEnabled: false` silences output and stops scheduling (master gain ramps to 0); `volume` (0–1) maps linearly to the master `GainNode`. Settings changes apply immediately via subscription.
- Built-in safeguards: same-cue throttle `SOUND_THROTTLE_MS` (40 ms, configurable), concurrent voice cap `MAX_SOUND_VOICES` (12), and permanent safe degradation if `AudioContext` creation fails/throws (no retries).
- Adding a cue = add a typed layer recipe in `src/core/sound/cues.ts` (keep durations short, gains restrained) + extend `SoundCueId`; keep cue bounds tests in `src/core/Sound.test.ts` passing. This is a platform change, never required for a new game. Settings UI lives in `SettingsDialog` under 音效 (accessible `role="switch"`, range slider disabled when muted, preview uses the `select` cue); clearing data calls `settings.reset()`.

## Share cards

- `src/core/share/` — `data.ts` (pure achievement/game card builders, percentages, ring angle, date/file-name/share-text helpers), `render.ts` (Canvas 2D renderer), `export.ts` (PNG blob, download, Web Share, cover loading), `types.ts`, all re-exported from `src/core` and `src/core/share`.
- **Never touch the DOM at module load.** Data helpers must stay pure and Node-testable; the renderer takes an existing `HTMLCanvasElement` plus an optional preloaded cover image and only runs in the browser.
- Share cards are original and self-contained: Canvas geometry + Chinese system fonts only, no remote assets. Themes use the same brand palette as the app (dark/light). Achievement card is 1080×1350; game card is 1080×1080.
- Achievement icon artwork lives in `src/core/achievements/icons.ts`; `AchievementIcon.tsx` and `drawAchievementIcon` both consume it. Add or adjust icons there only.
- UI entry points: `AchievementsPage`「生成分享图」 and `GameInfo`「生成挑战卡」 (desktop aside + mobile info drawer), both opening `ShareCardDialog`. Keep sound/modal calls in UI components, not in `core/share`.
- Export path: `canvasToPngBlob` → `downloadBlob` (always `revokeObjectURL`) and, when `navigator.canShare({ files })` accepts PNG, `shareFile` (ignore `AbortError`). Hide the share button when unsupported and show a retryable error if Canvas is unavailable.

## PWA & offline

- **No new npm dependencies** (no Workbox): the service worker is hand-written and generated at build time by `src/pwa/buildPlugin.ts` (`apply: 'build'`, `closeBundle` after Vite copies `public/`). Never commit `dist/sw.js`; it is build output.
- **Manifest** (`public/manifest.webmanifest`): keep `start_url` / `scope` / `id` as `./` and icon `src` relative (`icons/...`) so the manifest works under any `BASE_PATH`. `index.html` links `./manifest.webmanifest`, `./icons/apple-touch-icon.png`, and `theme-color` with relative URLs too.
- **Icons**: original PNGs in `public/icons/` (192/512 any, 192/512 maskable, 180 apple-touch-icon) are produced by `scripts/generate-icons.mjs` (`pnpm icons`) with a pure-Node rasterizer + PNG encoder (same visual language as `favicon.svg`). If branding changes, update the script and rerun it; `src/pwa/manifest.test.ts` validates manifest fields plus PNG dimensions, opacity and transparency.
- **Precache list**: every file in `dist/` except `sw.js`, `*.map` and dotfiles (e.g. `assets/.gitkeep`) is automatically included. New `public/` assets and new lazy game chunks (including Phaser) need no manual list edits. Large or non-offline-only files should not be dropped into `public/` without revisiting `isPrecacheableFile` in `src/pwa/precache.ts`.
- **Cache version & cleanup**: cache names are `mini-games-precache-<12hex>` / `mini-games-runtime-<12hex>`, versioned by sorted paths + content hashes (`computeCacheVersion`). Activation deletes all other caches with the `mini-games-` prefix, then calls `clients.claim()`. Changing cache naming/layout requires updating `src/pwa/swSource.ts`, `precache.ts` and their tests (bump `VERSION_SALT` when the precache format changes).
- **Runtime strategies**: navigations are network-first with cached `index.html` fallback (HashRouter routes refresh offline); precached assets are cache-first; other same-origin GET requests use stale-while-revalidate with runtime cache backfill; non-GET and cross-origin requests are never intercepted. Resolve URLs against `self.registration.scope` / `import.meta.env.BASE_URL`; never hardcode `/mini-games/`.
- **Registration**: `registerServiceWorker()` is called from `src/main.tsx`, runs only when `import.meta.env.PROD` is true and `navigator.serviceWorker` exists, and swallows failures. `pnpm dev` must never emit or register a service worker. If a new worker takes over an already-controlled page, registration reloads it once (`controllerchange`); first-time installs do not reload. Update flow: fresh precache (`cache: 'reload'`) → `skipWaiting` → activate deletes old caches → `clients.claim`.
- Verify PWA behavior with `pnpm build && pnpm preview` (HTTPS or localhost required), including an offline reload — unit tests cannot exercise service worker install/fetch behavior.

## Asset & input rules

- **Assets live in the game folder** (SVG/CSS/Canvas preferred; Phaser vector drawing needs no files). `metadata.thumbnail` imports the game's `cover.svg`; missing/broken covers fall back to `src/assets/default-cover.svg`.
- No remote services, CDNs or external fonts — and no external audio files: sound effects come from the shared procedural `sound` module. Everything must work offline after build.
- Phaser games (`snake`) must pass `parent` inside the container, use `Phaser.Scale.RESIZE` + `ResizeObserver`, `audio: { noAudio: true }`, and call `game.destroy(true)` on unmount. Keyboard input is event-driven (not `JustDown` polling), and `addCapture` prevents page scroll.
- Non-Phaser games (`minesweeper` React root, `tetris` Canvas 2D + pure engine) manage their own DOM inside `mount(container)`.
- Touch: interactive/overlay controls use `.touch-controls` patterns gated by `@media (pointer: coarse)`; game root sets `touch-action: none` (or `manipulation`). Game keys call `preventDefault()`.
- Phaser is lazy-loaded: the lobby bundle must never import `phaser`. Keep per-game pure logic in `engine.ts` (unit-testable, no DOM).

## Code style

- TypeScript strict; no `any`; use `import type` for types. Tailwind utilities + semantic CSS tokens; game surfaces may use fixed dark palettes.
- React function components, hooks only; no external state library. Icons are inline SVG in `src/components/icons.tsx`.
- Formatting via Prettier (`.prettierrc`), lint via ESLint flat config (`typescript-eslint`, `react-hooks`). Run `pnpm lint` and `pnpm typecheck` before finishing.
- Unused variables/params fail `tsc`. Avoid leaving debug hooks (`window.__*`) in committed code.

## Testing conventions

- Tests are `src/**/*.test.ts` (Vitest, node env; no jsdom). Helpers in `src/test/helpers.ts` (MemoryStorage, fake modules, deferred, seeded RNG). Tooling tests live in `scripts/**/*.test.mjs` and use temp fixtures.
- Cover: auto-discovery assembly/validation (`discoverGames.test.ts`), metadata rules for every discovered game, storage isolation/corruption, recent plays, favorites, settings/theme resolution, library filtering, GameManager lifecycle/errors/races/resource cleanup, game rule engines (snake, minesweeper, tetris), and PWA (`src/pwa/*.test.ts`: precache filtering/version hashing, cache cleanup, SW source, build plugin output, registration/update reload, manifest/icon validation).
- Share cards: pure data/file-name/percentage/ring helpers and built-in catalogue counts in `src/core/share/share.test.ts`; icon geometry coverage in `src/core/achievements/icons.test.ts`. Verify the rendered PNG and dialog in a real browser (preview pixels non-blank, PNG magic/dimensions, narrow widths, focus/scroll cleanup) — node tests cannot exercise Canvas.
- For UI/runtime changes, also run the app (`pnpm dev` or `pnpm preview`) and play each affected game; unit tests do not exercise Phaser/Canvas/React rendering.
- `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm build` must pass before committing.

## Developer tooling

- **`pnpm new:game <id>`** — scaffolds `src/games/<id>/` only; the folder is auto-discovered, so no shared file is edited.
  - Options: `--name`, `--description`, `--type react|canvas|phaser` (default `react`), `--category a,b`, `--help`.
  - Generates `metadata.ts`, `index.ts`, original `cover.svg`, pure `engine.ts` + `engine.test.ts`, `styles.css`, and a playable GameModule implementation (`App.tsx` for React, scene for Phaser). All templates support pause/resume, keyboard/touch input, theme tokens and mobile layouts; Phaser uses `phaserLifecycle`, `RESIZE`, `noAudio: true` and lazy loading.
  - Refuses existing directories/ids and rolls back the game folder if writing fails; the generated code must pass `pnpm run doctor` and all checks out of the box.
  - Never commit the generated demo unchanged: replace the demo rules, wire sound/storage, then update README/ROADMAP in a separate docs pass.
- **`pnpm run doctor`** — static check for every game (CI runs it before Build; non-zero exit on errors):
  - required files (`metadata.ts`, `index.ts`, `cover.svg`, at least one test), directory/id consistency, metadata rules, valid categories, cover `viewBox`;
  - `registry.ts` stays a pure auto-discovery file (metadata glob eager + index glob lazy, no hardcoded game ids), and `metadata.test.ts` stays glob-driven without hardcoded ids;
  - no external URLs / remote fonts / CDNs / external audio, no direct `localStorage`, no self-created `AudioContext`;
  - no `sound.play`, `achievements.*`, `document` or `window` in pure `engine.ts` files (game-layer sound / CSS / local helpers inside the game folder are fine);
  - Phaser only in game folders that follow the `phaserLifecycle` / `RESIZE` / `noAudio` / `parent` conventions.
  - Reports include file paths and line numbers. Game code stays untouched by the doctor; fix the violation or the scanner rule with tests (`scripts/*.test.mjs`).

## GitHub Pages deploy

- `HashRouter` only (no server rewrites; refresh on `#/games/snake` must work).
- `vite.config.ts` reads `base` from `BASE_PATH` env (default `/mini-games/`). CI sets `BASE_PATH: /${{ github.event.repository.name }}/`. Never hardcode the repo name in app code; import assets via ES imports so Vite rewrites URLs.
- Workflow `.github/workflows/deploy.yml`: push to `main` or manual dispatch → install, test, build, upload artifact, deploy-pages. Repo Settings → Pages → Source must be "GitHub Actions".
- A user site repo (`<user>.github.io`) needs `BASE_PATH: /`.

## Adding a game (standard flow)

The catalogue is auto-discovered: `src/games/registry.ts` globs `./*/metadata.ts` (eager) and `./*/index.ts` (lazy). **The game folder is the registration** — creating it is the whole integration.

**Directory-scoped changes:** keep game work inside `src/games/<id>/`. Platform-level files (`registry.ts`, `metadata.test.ts`, `src/styles/index.css`, `src/games/soundCues.ts`, `src/core/`, `README.md`, `docs/ROADMAP.md`, `docs/GAMES.md`) are updated separately when integrating or documenting games.

1. Read this file and one existing game (`src/games/tetris/` for Canvas/engine+tests, `src/games/minesweeper/` for React, `src/games/snake/` for Phaser).
2. Run `pnpm new:game <id> --name "<中文名>" --description "<描述>" --type react|canvas|phaser --category a,b`. It creates the folder with metadata, cover, engine + tests, styles and a playable module; no other file changes. (Manual route: create the same files in `src/games/<id>/`.)
3. Replace the demo engine and UI with the real rules. Keep everything the game needs inside its folder: `styles.css` imported by game code, SVG/Canvas assets, local helper modules and optional local event→cue mapping. Use global `sound.play('<cueId>')`, `storage.game('<id>')`, and `achievements.reportGameEvent(...)` only in the UI/Game layer; pure `engine.ts` stays DOM/platform-free. A dedicated milestone achievement is optional — platform achievements are computed automatically from the registry.
4. Run `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm run doctor`.
5. Start `pnpm dev`, open the game, verify play/restart/pause/exit/mobile controls, then switch to another game and back to confirm cleanup (no console errors, no leftover canvas/timers).
6. Game assets and lazy chunks are precached automatically by the PWA build plugin; no list edits are needed.
