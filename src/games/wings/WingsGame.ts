import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import {
  DIFFICULTIES,
  DIFFICULTY_KEY,
  DIFFICULTY_ORDER,
  RECORDS_KEY,
  WingsEngine,
  recordRun,
  sanitizeDifficulty,
  sanitizeRecordBook,
  type DifficultyId,
  type RecordBook,
  type RunSummary,
  type WingsEvent,
  type WingsStatus,
} from './engine';
import {
  computeLayout,
  drawScene,
  gradeLabel,
  reasonLabel,
  type Floater,
  type Particle,
  type VisualState,
  type WingsLayout,
} from './renderer';
import './styles.css';

const store = storage.game('wings');

const MAX_FRAME_MS = 50;
const PARTICLE_CAP = 200;
const FLOATER_CAP = 24;
const FLASH_MS = 420;
const SHAKE_MS = 300;
const WING_DECAY_MS = 260;
const LOSE_DELAY_MS = 240;
const RECORD_DELAY_MS = 560;
const RESTART_GUARD_MS = 280;
const IDLE_DRIFT = 22;

/** Canvas 2D clockwork-kite flyer with keyboard, mouse and touch controls. */
export class WingsGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private toolbar: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;
  private diffButtons = new Map<DifficultyId, HTMLButtonElement>();
  private cleanups: Array<() => void> = [];

  private engine = new WingsEngine();
  private book: RecordBook = sanitizeRecordBook(null);
  private lastSummary: RunSummary | null = null;
  private newRecord = false;
  private overAt = 0;

  private resizeObserver: ResizeObserver | null = null;
  private motionQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private lastStatus: WingsStatus | null = null;

  private layout: WingsLayout = computeLayout(360, 640, 1, 44);
  private particles: Particle[] = [];
  private floaters: Floater[] = [];
  private idleDrift = 0;
  private visualTimeMs = 0;
  private wingBoost = 0;
  private flash = 0;
  private shakeMs = 0;
  private shakeX = 0;
  private shakeY = 0;

  mount(container: HTMLElement): void {
    this.runCleanups();
    this.destroyed = false;
    this.paused = false;
    this.clearTimers();

    const difficulty = sanitizeDifficulty(store.get<unknown>(DIFFICULTY_KEY, 'standard'));
    this.book = sanitizeRecordBook(store.get<unknown>(RECORDS_KEY, null));
    this.engine = new WingsEngine({ difficulty });
    this.lastSummary = null;
    this.newRecord = false;
    this.lastStatus = null;
    this.idleDrift = 0;
    this.visualTimeMs = 0;
    this.resetEffects();

    const root = document.createElement('div');
    root.className = 'wg-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '振翅飞行');

    const canvas = document.createElement('canvas');
    canvas.className = 'wg-canvas';
    canvas.setAttribute('aria-label', '振翅飞行山谷场景');
    root.appendChild(canvas);

    const toolbar = this.buildToolbar();
    root.appendChild(toolbar);

    const statusEl = document.createElement('div');
    statusEl.className = 'wg-sr';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    root.appendChild(statusEl);

    container.appendChild(root);

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      root.remove();
      this.runCleanups();
      throw new Error('Canvas 2D context is not available');
    }

    this.root = root;
    this.canvas = canvas;
    this.ctx = ctx;
    this.toolbar = toolbar;
    this.statusEl = statusEl;

    this.reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof window.matchMedia === 'function') {
      const query = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.motionQuery = query;
      query.addEventListener('change', this.onMotionPreferenceChange);
    }

    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('pointerup', this.onWindowPointerUp, true);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('contextmenu', this.onContextMenu);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.destroyed) return;
        this.computeSize();
        this.render();
      });
      this.resizeObserver.observe(root);
    }

    this.computeSize();
    this.syncControls(true);
    this.updateAriaStatus();
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.engine.pause();
    this.updateAriaStatus();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.engine.resume();
    this.updateAriaStatus();
    this.startLoop();
  }

  unmount(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.paused = true;
    this.clearTimers();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.motionQuery) {
      this.motionQuery.removeEventListener('change', this.onMotionPreferenceChange);
      this.motionQuery = null;
    }
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('pointerup', this.onWindowPointerUp, true);
    const canvas = this.canvas;
    if (canvas) {
      canvas.removeEventListener('pointerdown', this.onPointerDown);
      canvas.removeEventListener('contextmenu', this.onContextMenu);
    }
    this.runCleanups();
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
    this.toolbar = null;
    this.statusEl = null;
    this.particles = [];
    this.floaters = [];
    this.diffButtons.clear();
    this.lastSummary = null;
  }

  private runCleanups(): void {
    for (const cleanup of this.cleanups) {
      try {
        cleanup();
      } catch {
        // Ignore listener cleanup failures; the DOM node is detached anyway.
      }
    }
    this.cleanups = [];
  }

  private buildToolbar(): HTMLDivElement {
    const toolbar = document.createElement('div');
    toolbar.className = 'wg-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '振翅飞行工具栏');

    const brand = document.createElement('span');
    brand.className = 'wg-brand';
    brand.textContent = '振翅飞行';
    toolbar.appendChild(brand);

    const right = document.createElement('div');
    right.className = 'wg-toolbar-right';

    const group = document.createElement('div');
    group.className = 'wg-diff';
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', '难度');

    this.diffButtons.clear();
    for (const id of DIFFICULTY_ORDER) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'wg-diff-btn';
      button.textContent = DIFFICULTIES[id].label;
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', 'false');
      button.setAttribute('data-difficulty', id);
      const onClick = (event: MouseEvent): void => this.onDifficultyClick(id, event);
      button.addEventListener('click', onClick);
      this.cleanups.push(() => button.removeEventListener('click', onClick));
      group.appendChild(button);
      this.diffButtons.set(id, button);
    }
    right.appendChild(group);

    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'wg-restart';
    restart.setAttribute('aria-label', '重新开始');
    restart.title = '重新开始 (R)';
    const icon = document.createElement('span');
    icon.className = 'wg-restart-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '↻';
    const label = document.createElement('span');
    label.className = 'wg-restart-label';
    label.textContent = '重开';
    restart.append(icon, label);
    restart.addEventListener('click', this.onRestartClick);
    this.cleanups.push(() => restart.removeEventListener('click', this.onRestartClick));
    right.appendChild(restart);

    toolbar.appendChild(right);
    return toolbar;
  }

  private onRestartClick = (event: MouseEvent): void => {
    if (event.detail > 0) (event.currentTarget as HTMLElement | null)?.blur();
    if (this.destroyed || this.paused) return;
    this.enterReady('click', true);
  };

  private onDifficultyClick(id: DifficultyId, event: MouseEvent): void {
    if (event.detail > 0) (event.currentTarget as HTMLElement | null)?.blur();
    if (this.destroyed || this.paused) return;
    this.applyDifficulty(id, 'click');
  }

  private onMotionPreferenceChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (this.destroyed) return;
    if (this.reducedMotion) {
      this.particles = [];
      this.shakeMs = 0;
      this.shakeX = 0;
      this.shakeY = 0;
    }
    this.render();
  };

  private applyDifficulty(difficulty: DifficultyId, cue: 'click' | 'select' | null): void {
    if (!this.engine.setDifficulty(difficulty)) return;
    store.set(DIFFICULTY_KEY, difficulty);
    this.clearTimers();
    this.lastSummary = null;
    this.newRecord = false;
    this.resetEffects();
    if (cue) sound.play(cue);
    this.syncControls(true);
    this.updateAriaStatus();
    this.render();
  }

  /** Moves to the ready screen. `allowFromAny` maps to engine.restart(). */
  private enterReady(cue: 'select' | 'click', allowFromAny: boolean): void {
    if (this.destroyed || this.paused) return;
    const ok = allowFromAny ? this.engine.restart() : this.engine.start();
    if (!ok) return;
    this.clearTimers();
    this.lastSummary = null;
    this.newRecord = false;
    this.resetEffects();
    sound.play(cue);
    this.syncControls(true);
    this.updateAriaStatus();
    this.render();
  }

  private flap(): void {
    if (this.destroyed || this.paused) return;
    if (!this.engine.flap()) return;
    this.wingBoost = 1;
    this.spawnFlapPuff();
    sound.play('flip');
    this.syncControls();
    this.updateAriaStatus();
  }

  /** One primary input from a pointer or the keyboard. */
  private primaryAction(fromPointer: boolean): void {
    if (this.destroyed || this.paused) return;
    const status = this.engine.status;
    if (status === 'idle') {
      this.enterReady('select', false);
      return;
    }
    if (status === 'ready' || status === 'playing') {
      this.flap();
      return;
    }
    if (status === 'over') {
      if (fromPointer && performance.now() - this.overAt < RESTART_GUARD_MS) return;
      this.enterReady('select', false);
    }
  }

  private resetEffects(): void {
    this.particles = [];
    this.floaters = [];
    this.wingBoost = 0;
    this.flash = 0;
    this.shakeMs = 0;
    this.shakeX = 0;
    this.shakeY = 0;
  }

  private schedule(callback: () => void, delay: number): void {
    const id = setTimeout(() => {
      this.timers.delete(id);
      if (!this.destroyed) callback();
    }, delay);
    this.timers.add(id);
  }

  private clearTimers(): void {
    for (const id of this.timers) clearTimeout(id);
    this.timers.clear();
  }

  private startLoop(): void {
    if (this.rafId !== null || this.destroyed || this.paused) return;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  private frame = (now: number): void => {
    this.rafId = null;
    if (this.destroyed || this.paused) return;
    const dt = Math.min(Math.max(now - this.lastTime, 0), MAX_FRAME_MS);
    this.lastTime = now;
    this.tick(dt);
    this.render();
    if (!this.destroyed && !this.paused) {
      this.rafId = requestAnimationFrame(this.frame);
    }
  };

  private tick(dtMs: number): void {
    this.visualTimeMs += dtMs;
    this.wingBoost = Math.max(0, this.wingBoost - dtMs / WING_DECAY_MS);
    this.flash = Math.max(0, this.flash - dtMs / FLASH_MS);
    this.shakeMs = Math.max(0, this.shakeMs - dtMs);
    this.updateShake();
    this.updateParticles(dtMs);
    this.updateFloaters(dtMs);

    const engine = this.engine;
    if (engine.status === 'playing') {
      const events = engine.update(dtMs / 1000);
      if (events.length > 0) this.processEvents(events);
    } else if (engine.status === 'idle' || engine.status === 'ready') {
      if (!this.reducedMotion) this.idleDrift += (IDLE_DRIFT * dtMs) / 1000;
    }
    this.syncControls();
  }

  private processEvents(events: WingsEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'score': {
          sound.play('score');
          this.spawnScoreBurst(event.x, event.y);
          this.addFloater(event.x + 18, event.y - 12, '+1', '#ffe6a1', 28, 760);
          break;
        }
        case 'stage-up': {
          sound.play('wave');
          this.spawnScoreBurst(this.engine.kite.x + 4, this.engine.kite.y - 26);
          this.addFloater(
            this.engine.kite.x,
            this.engine.kite.y - 58,
            '提速！',
            '#ffb08c',
            24,
            900,
          );
          this.updateAriaStatus();
          break;
        }
        case 'crash': {
          sound.play('hit');
          this.flash = 1;
          this.shakeMs = this.reducedMotion ? 0 : SHAKE_MS;
          this.spawnCrashBurst(event.x, event.y);
          break;
        }
        case 'game-over': {
          this.finishRun(event.summary);
          break;
        }
        default:
          break;
      }
    }
  }

  private finishRun(summary: RunSummary): void {
    this.lastSummary = summary;
    this.overAt = performance.now();
    const result = recordRun(this.book, summary.difficulty, {
      score: summary.score,
      grade: summary.grade,
      flaps: summary.flaps,
    });
    this.book = result.book;
    this.newRecord = result.newRecord;
    store.set(RECORDS_KEY, this.book);
    this.schedule(() => sound.play('lose'), LOSE_DELAY_MS);
    if (result.newRecord) {
      this.schedule(() => sound.play('powerup'), RECORD_DELAY_MS);
    } else if (summary.grade === 'gold') {
      this.schedule(() => sound.play('win'), RECORD_DELAY_MS);
    }
    this.syncControls(true);
    this.updateAriaStatus();
  }

  private updateShake(): void {
    if (this.shakeMs <= 0 || this.reducedMotion) {
      this.shakeX = 0;
      this.shakeY = 0;
      return;
    }
    const amplitude = 7 * (this.shakeMs / SHAKE_MS);
    this.shakeX = (Math.random() * 2 - 1) * amplitude;
    this.shakeY = (Math.random() * 2 - 1) * amplitude;
  }

  private updateParticles(dtMs: number): void {
    if (this.particles.length === 0) return;
    const dt = dtMs / 1000;
    const drag = Math.exp(-dtMs / 520);
    const next: Particle[] = [];
    for (const particle of this.particles) {
      particle.life -= dtMs;
      if (particle.life <= 0) continue;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vx *= drag;
      particle.vy = particle.vy * drag + particle.gravity * dt;
      particle.rot += particle.vrot * dt;
      next.push(particle);
    }
    this.particles = next;
  }

  private updateFloaters(dtMs: number): void {
    if (this.floaters.length === 0) return;
    const dt = dtMs / 1000;
    const next: Floater[] = [];
    for (const floater of this.floaters) {
      floater.life -= dtMs;
      if (floater.life <= 0) continue;
      floater.y += floater.vy * dt;
      floater.vy *= Math.exp(-dtMs / 900);
      next.push(floater);
    }
    this.floaters = next;
  }

  private addFloater(
    x: number,
    y: number,
    text: string,
    color: string,
    size: number,
    lifeMs: number,
  ): void {
    this.floaters.push({
      x,
      y,
      text,
      color,
      size,
      life: lifeMs,
      maxLife: lifeMs,
      vy: this.reducedMotion ? 0 : -54,
    });
    if (this.floaters.length > FLOATER_CAP) {
      this.floaters.splice(0, this.floaters.length - FLOATER_CAP);
    }
  }

  private spawnParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    lifeMs: number,
    size: number,
    color: string,
    shape: Particle['shape'],
    gravity: number,
    vrot: number,
  ): void {
    if (this.reducedMotion) return;
    this.particles.push({
      x,
      y,
      vx,
      vy,
      life: lifeMs,
      maxLife: lifeMs,
      size,
      color,
      gravity,
      shape,
      rot: Math.random() * Math.PI * 2,
      vrot,
    });
    if (this.particles.length > PARTICLE_CAP) {
      this.particles.splice(0, this.particles.length - PARTICLE_CAP);
    }
  }

  private spawnFlapPuff(): void {
    const kite = this.engine.kite;
    for (let index = 0; index < 5; index += 1) {
      const angle = Math.PI * (0.58 + Math.random() * 0.34);
      const speed = 36 + Math.random() * 74;
      this.spawnParticle(
        kite.x - 20,
        kite.y + 5 + Math.random() * 7,
        Math.cos(angle) * speed - 28,
        Math.sin(angle) * speed + 8,
        280 + Math.random() * 220,
        1.8 + Math.random() * 1.6,
        index % 2 === 0 ? '#fff1d6' : '#f47a5f',
        'petal',
        30,
        (Math.random() - 0.5) * 7,
      );
    }
  }

  private spawnScoreBurst(x: number, y: number): void {
    const colors = ['#ffe6a1', '#fff6e2', '#7fd6c2', '#f2b84b'];
    for (let index = 0; index < 9; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 54 + Math.random() * 104;
      this.spawnParticle(
        x + (Math.random() - 0.5) * 12,
        y + (Math.random() - 0.5) * 12,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed - 26,
        360 + Math.random() * 240,
        1.5 + Math.random() * 1.8,
        colors[index % colors.length]!,
        'dot',
        24,
        0,
      );
    }
  }

  private spawnCrashBurst(x: number, y: number): void {
    const colors = ['#ef6f5b', '#ffd27a', '#fff1d6', '#7fd6c2', '#f2b84b'];
    for (let index = 0; index < 24; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 70 + Math.random() * 180;
      this.spawnParticle(
        x + (Math.random() - 0.5) * 10,
        y + (Math.random() - 0.5) * 10,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed - 70,
        420 + Math.random() * 380,
        2.4 + Math.random() * 2.4,
        colors[index % colors.length]!,
        index % 2 === 0 ? 'scrap' : 'dot',
        330,
        (Math.random() - 0.5) * 12,
      );
    }
  }

  private syncControls(force = false): void {
    const status = this.engine.status;
    if (!force && status === this.lastStatus) return;
    this.lastStatus = status;
    const locked = status === 'playing' || status === 'paused';
    for (const [id, button] of this.diffButtons) {
      const active = this.engine.difficulty === id;
      button.classList.toggle('wg-diff-btn-active', active);
      button.setAttribute('aria-checked', active ? 'true' : 'false');
      button.disabled = locked;
    }
    this.updateAriaStatus();
  }

  private updateAriaStatus(): void {
    const element = this.statusEl;
    if (!element) return;
    const engine = this.engine;
    const spec = DIFFICULTIES[engine.difficulty];
    const best = this.book[engine.difficulty]?.best ?? 0;
    let text: string;
    if (engine.status === 'idle') {
      text = `振翅飞行，${spec.label}难度，最高分 ${best}，点击或按空格开始`;
    } else if (engine.status === 'ready') {
      text = `准备起飞，${spec.label}难度，点击或按空格振翅`;
    } else if (engine.status === 'over') {
      const summary = this.lastSummary;
      text = summary
        ? `本局结束，得分 ${summary.score}，${gradeLabel(summary.grade)}，${reasonLabel(summary.reason)}${this.newRecord ? '，新纪录' : ''}，点击或按空格再来一局`
        : `本局结束，最高分 ${best}`;
    } else if (engine.status === 'paused') {
      text = '游戏已暂停';
    } else {
      text = `飞行中，得分 ${engine.score}，阶段 ${engine.stage}，${spec.label}难度`;
    }
    if (element.textContent !== text) element.textContent = text;
  }

  private computeSize(): void {
    const root = this.root;
    const canvas = this.canvas;
    if (!root || !canvas) return;
    const w = Math.max(1, Math.floor(root.clientWidth));
    const h = Math.max(1, Math.floor(root.clientHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const toolbarH = this.toolbar ? Math.round(this.toolbar.getBoundingClientRect().height) : 44;
    this.layout = computeLayout(w, h, dpr, toolbarH);
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const engine = this.engine;
    const visual: VisualState = {
      timeMs: this.visualTimeMs,
      scroll: this.idleDrift + engine.state.distance,
      particles: this.particles,
      floaters: this.floaters,
      wingBoost: this.wingBoost,
      flash: this.flash,
      shakeX: this.shakeX,
      shakeY: this.shakeY,
      reducedMotion: this.reducedMotion,
      best: this.book[engine.difficulty]?.best ?? 0,
      newRecord: this.newRecord,
      summary: this.lastSummary,
    };
    drawScene(ctx, this.layout, engine, visual);
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    this.primaryAction(true);
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  /**
   * Pointer clicks on the host page's toolbar buttons leave focus on them, which would make
   * the next Space / Enter press re-trigger that button instead of flapping. Blur buttons
   * outside the game after a pointer click; keyboard focus (no pointer) is left untouched.
   */
  private onWindowPointerUp = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (!target || typeof target.closest !== 'function') return;
    const button = target.closest('button, a');
    if (!(button instanceof HTMLElement)) return;
    if (this.root && this.root.contains(button)) return;
    button.blur();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed || this.paused) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'BUTTON' ||
        target.tagName === 'A' ||
        target.isContentEditable)
    ) {
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key.toLowerCase();

    if (key === ' ' || key === 'spacebar' || key === 'arrowup' || key === 'w' || key === 'enter') {
      event.preventDefault();
      if (event.repeat) return;
      this.primaryAction(false);
      return;
    }
    if (key === 'arrowdown' || key === 's') {
      event.preventDefault();
      return;
    }
    if (key === 'r') {
      event.preventDefault();
      if (event.repeat) return;
      this.enterReady('select', true);
    }
  };
}
