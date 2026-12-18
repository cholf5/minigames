import { describe, expect, it } from 'vitest';
import { ACHIEVEMENTS } from './definitions';
import { ACHIEVEMENT_ICON_SHAPES } from './icons';

describe('achievement icon geometry', () => {
  it('covers every achievement icon used by the catalogue', () => {
    for (const achievement of ACHIEVEMENTS) {
      const shapes = ACHIEVEMENT_ICON_SHAPES[achievement.icon];
      expect(shapes, achievement.icon).toBeDefined();
      expect(shapes.length).toBeGreaterThan(0);
    }
  });

  it('defines all 41 original icon keys', () => {
    expect(Object.keys(ACHIEVEMENT_ICON_SHAPES)).toHaveLength(41);
  });

  it('contains valid geometry for each shape', () => {
    for (const [icon, shapes] of Object.entries(ACHIEVEMENT_ICON_SHAPES)) {
      for (const shape of shapes) {
        expect(Number.isFinite(shape.opacity ?? 1), icon).toBe(true);
        if (shape.type === 'path') {
          expect(shape.d.length, icon).toBeGreaterThan(0);
        } else if (shape.type === 'circle') {
          expect(shape.r, icon).toBeGreaterThan(0);
        } else {
          expect(shape.width, icon).toBeGreaterThan(0);
          expect(shape.height, icon).toBeGreaterThan(0);
        }
      }
    }
  });
});
