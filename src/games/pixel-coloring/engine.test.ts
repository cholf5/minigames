import { describe, expect, it } from 'vitest';
import {
  COLORING_TEMPLATES,
  COLORING_TEMPLATE_IDS,
  ColoringEngine,
  DEFAULT_SETTINGS,
  createTemplate,
  emptyProgress,
  getTemplateById,
  isTemplateUnlocked,
  nextTemplateId,
  parseFills,
  pictureState,
  recordCompletion,
  rememberPicture,
  sanitizeFills,
  sanitizeProgress,
  sanitizeSettings,
  summarizeFills,
  templateTierLabel,
  updatePictureFills,
  type ColoringPalette,
  type ColoringTemplate,
} from './engine';
import { COLORING_SOURCES } from './templates';

const RED: ColoringPalette = { key: '1', color: '#ff0000', name: '红' };
const GREEN: ColoringPalette = { key: '2', color: '#00ff00', name: '绿' };

function makeTemplate(
  id: string,
  rows: readonly string[],
  palette: readonly ColoringPalette[] = [RED],
): ColoringTemplate {
  return createTemplate({ id, name: id, caption: `${id} 测试作品`, rows, palette });
}

function fillAll(engine: ColoringEngine): void {
  engine.template.targets.forEach((target, index) => {
    if (target >= 0) engine.paint(index, { autoPick: true });
  });
}

describe('像素涂色作品图库', () => {
  it('包含 12 幅原创作品，尺寸按 12 / 16 / 24 递进', () => {
    expect(COLORING_TEMPLATES).toHaveLength(12);
    expect(COLORING_TEMPLATE_IDS).toEqual(COLORING_TEMPLATES.map((template) => template.id));
    expect(new Set(COLORING_TEMPLATE_IDS).size).toBe(12);
    expect(COLORING_TEMPLATES.map((template) => template.size)).toEqual([
      12, 12, 12, 12, 16, 16, 16, 16, 24, 24, 24, 24,
    ]);
    expect(templateTierLabel(12)).toBe('入门');
    expect(templateTierLabel(16)).toBe('进阶');
    expect(templateTierLabel(24)).toBe('沉浸');
  });

  it('每幅作品的网格、调色板和统计彼此一致', () => {
    COLORING_SOURCES.forEach((source, index) => {
      const template = COLORING_TEMPLATES[index]!;
      expect(template.id).toBe(source.id);
      expect(template.name.trim().length).toBeGreaterThan(0);
      expect(template.caption.trim().length).toBeGreaterThan(0);
      expect(template.width).toBe(source.rows[0]!.length);
      expect(template.height).toBe(source.rows.length);
      expect(template.width).toBe(template.height);
      expect(template.index).toBe(index);
      expect(template.targets).toHaveLength(template.width * template.height);

      const keys = new Set(source.palette.map((entry) => entry.key));
      expect(keys.size).toBe(source.palette.length);
      source.palette.forEach((entry) => {
        expect(entry.key).toHaveLength(1);
        expect(entry.color).toMatch(/^#[0-9a-f]{6}$/i);
        expect(entry.name.trim().length).toBeGreaterThan(0);
      });

      for (const row of source.rows) expect(row).toHaveLength(template.width);
      for (const char of source.rows.join('')) {
        expect(char === '.' || keys.has(char)).toBe(true);
      }

      expect(template.totalCells).toBe(template.colorCounts.reduce((sum, count) => sum + count, 0));
      expect(template.totalCells).toBeGreaterThan(0);
      expect(template.colorCounts.every((count) => count > 0)).toBe(true);
      expect(
        template.targets.every((target) => target >= -1 && target < source.palette.length),
      ).toBe(true);
      expect(template.targets.some((target) => target < 0)).toBe(true);
    });
  });

  it('可以按 id 查找作品', () => {
    expect(getTemplateById('mushroom')?.name).toBe('晨光蘑菇');
    expect(getTemplateById('rabbit')?.size).toBe(24);
    expect(getTemplateById('missing')).toBeUndefined();
  });

  it('拒绝结构错误的模板', () => {
    expect(() => makeTemplate('bad-width', ['11', '1'])).toThrow(/宽度不一致/);
    expect(() => makeTemplate('unknown', ['13'], [RED])).toThrow(/未定义的颜色/);
    expect(() => makeTemplate('unused', ['11'], [RED, GREEN])).toThrow(/没有被使用/);
    expect(() => makeTemplate('dupe', ['11'], [RED, { ...GREEN, key: '1' }])).toThrow(/重复/);
    expect(() => makeTemplate('empty', ['..'], [RED])).toThrow(/没有可涂/);
    expect(() =>
      makeTemplate('bad-color', ['1'], [{ key: '1', color: 'red', name: '红' }]),
    ).toThrow(/#rrggbb/);
    expect(() =>
      makeTemplate('dot-key', ['1'], [{ key: '.', color: '#ff0000', name: '红' }]),
    ).toThrow(/单个非/);
    expect(() =>
      createTemplate({ id: '', name: 'x', caption: 'x', rows: ['1'], palette: [RED] }),
    ).toThrow(/缺少 id/);
  });
});

describe('单格涂色', () => {
  const template = makeTemplate('tiny', ['.11.', '1211', '.11.'], [RED, GREEN]);

  it('默认选中第一种颜色，涂对后更新完成度', () => {
    const engine = new ColoringEngine(template);
    expect(engine.selected).toBe(0);
    expect(engine.filledCount).toBe(0);
    expect(engine.percent).toBe(0);

    const result = engine.paint(1);
    expect(result.outcome).toBe('filled');
    expect(result.indices).toEqual([1]);
    expect(engine.fills[1]).toBe(0);
    expect(engine.filledCount).toBe(1);
    expect(engine.percent).toBe(12);
  });

  it('选色低于 0 或超出调色板时忽略', () => {
    const engine = new ColoringEngine(template);
    expect(engine.selectColor(-1)).toBe(false);
    expect(engine.selectColor(2)).toBe(false);
    expect(engine.selectColor(1)).toBe(true);
    expect(engine.selected).toBe(1);
  });

  it('颜色不对时只反馈，不写入错误颜色', () => {
    const engine = new ColoringEngine(template);
    engine.selectColor(1);
    const result = engine.paint(1);
    expect(result.outcome).toBe('wrong');
    expect(result.wrongIndex).toBe(1);
    expect(result.filled).toBe(0);
    expect(engine.fills[1]).toBe(-1);
  });

  it('自动选色会切换到目标颜色并涂上', () => {
    const engine = new ColoringEngine(template);
    engine.selectColor(1);
    const result = engine.paint(1, { autoPick: true });
    expect(result.outcome).toBe('filled');
    expect(result.colorChanged).toBe(true);
    expect(result.selectedColor).toBe(0);
    expect(engine.selected).toBe(0);
    expect(engine.fills[1]).toBe(0);
  });

  it('留白、已涂与越界格子不会重复生效', () => {
    const engine = new ColoringEngine(template);
    expect(engine.paint(0).outcome).toBe('blank');
    expect(engine.paint(11).outcome).toBe('blank');
    expect(engine.paint(999).outcome).toBe('blank');
    expect(engine.paint(1.5).outcome).toBe('blank');
    expect(engine.paint(1).outcome).toBe('filled');
    expect(engine.paint(1).outcome).toBe('already');
  });

  it('剩余数量随涂色减少', () => {
    const engine = new ColoringEngine(template);
    expect(engine.remainingByColor()).toEqual([7, 1]);
    engine.paint(1);
    engine.paint(2);
    expect(engine.remainingByColor()).toEqual([5, 1]);
  });
});

describe('行列完成与整幅完成', () => {
  it('记录刚完成的行与列，涂满时进入完成状态', () => {
    const template = makeTemplate('two', ['11', '11']);
    const engine = new ColoringEngine(template);

    const first = engine.paint(0);
    expect(first.completedRows).toEqual([]);
    expect(first.completedCols).toEqual([]);
    expect(first.completed).toBe(false);

    const second = engine.paint(1);
    expect(second.completedRows).toEqual([0]);
    expect(second.completedCols).toEqual([]);

    const third = engine.paint(2);
    expect(third.completedRows).toEqual([]);
    expect(third.completedCols).toEqual([0]);
    expect(third.completedColor).toBeNull();

    const fourth = engine.paint(3);
    expect(fourth.completed).toBe(true);
    expect(fourth.percent).toBe(100);
    expect(fourth.completedColor).toBe(0);
    expect(engine.status).toBe('complete');
    expect(engine.complete).toBe(true);
    expect(engine.rowComplete(0)).toBe(true);
    expect(engine.columnComplete(1)).toBe(true);
    expect(engine.paint(0).outcome).toBe('locked');
  });

  it('没有可涂格子的行列不算完成', () => {
    const template = makeTemplate('sparse', ['11..', '....']);
    const engine = new ColoringEngine(template);
    engine.paint(0);
    engine.paint(1);
    expect(engine.rowComplete(0)).toBe(true);
    expect(engine.rowComplete(1)).toBe(false);
    expect(engine.status).toBe('complete');
  });

  it('清空后回到可玩状态', () => {
    const template = makeTemplate('clear', ['11', '11']);
    const engine = new ColoringEngine(template);
    fillAll(engine);
    expect(engine.complete).toBe(true);

    engine.clearAll();
    expect(engine.status).toBe('playing');
    expect(engine.filledCount).toBe(0);
    expect(engine.percent).toBe(0);
    expect(engine.rowComplete(0)).toBe(false);
    expect(engine.serializeFills()).toBe('....');
  });
});

describe('区域填充', () => {
  it('只涂相连的同色待涂格子', () => {
    const template = makeTemplate('regions', ['11.2', '11.2', '...2', '2222'], [RED, GREEN]);
    const engine = new ColoringEngine(template);
    const result = engine.paint(0, { regionFill: true });
    expect(result.outcome).toBe('filled');
    expect(result.indices).toEqual([0, 1, 4, 5]);
    expect(result.completedColor).toBe(0);
    expect(engine.filledCount).toBe(4);
    expect(engine.fills[3]).toBe(-1);
  });

  it('区域填充同样接受自动选色与错误颜色反馈', () => {
    const template = makeTemplate('regions2', ['11.2', '11.2', '...2', '2222'], [RED, GREEN]);
    const engine = new ColoringEngine(template);
    engine.selectColor(0);
    expect(engine.paint(3, { regionFill: true }).outcome).toBe('wrong');
    expect(engine.filledCount).toBe(0);

    const auto = engine.paint(3, { regionFill: true, autoPick: true });
    expect(auto.outcome).toBe('filled');
    expect(auto.colorChanged).toBe(true);
    expect(auto.indices).toEqual([3, 7, 11, 12, 13, 14, 15]);
    expect(auto.completedColor).toBe(1);
  });

  it('可以跨过已涂的同色格子继续填充剩余区域', () => {
    const template = makeTemplate('bridge', ['111']);
    const engine = new ColoringEngine(template);
    engine.paint(1);
    const result = engine.paint(0, { regionFill: true });
    expect(result.indices).toEqual([0, 2]);
    expect(engine.status).toBe('complete');
  });
});

describe('涂色编码与清洗', () => {
  const template = makeTemplate('encode', ['.11.', '1211', '.11.'], [RED, GREEN]);

  it('序列化与恢复保持一致', () => {
    const engine = new ColoringEngine(template);
    engine.paint(1);
    engine.paint(2);
    const encoded = engine.serializeFills();
    expect(encoded).toBe('.11.........');
    expect(encoded).toHaveLength(template.targets.length);

    const restored = new ColoringEngine(template, parseFills(template, encoded));
    expect(restored.fills).toEqual(engine.fills);
    expect(restored.filledCount).toBe(2);
  });

  it('清洗掉错误颜色、未知字符与错误长度', () => {
    expect(sanitizeFills(template, '2...........')).toBe('............');
    expect(sanitizeFills(template, 'x...........')).toBe('............');
    expect(sanitizeFills(template, '1')).toBeNull();
    expect(sanitizeFills(template, 42)).toBeNull();
    expect(sanitizeFills(template, null)).toBeNull();

    const parsed = parseFills(template, '2...........');
    expect(parsed.every((fill) => fill === -1)).toBe(true);
  });

  it('统计已存储涂色的完成度', () => {
    const engine = new ColoringEngine(template);
    engine.paint(1);
    const summary = summarizeFills(template, engine.serializeFills());
    expect(summary).toEqual({ filled: 1, total: 8, percent: 12, complete: false });
    expect(summarizeFills(template, null)).toEqual({
      filled: 0,
      total: 8,
      percent: 0,
      complete: false,
    });
  });
});

describe('进度、解锁与设置持久化', () => {
  const [first, second, third] = COLORING_TEMPLATES;

  it('空进度从第一幅开始', () => {
    const progress = emptyProgress(COLORING_TEMPLATES);
    expect(progress.selectedId).toBe(first!.id);
    expect(progress.pictures).toEqual({});
    expect(progress.completed).toEqual([]);
    expect(emptyProgress([]).selectedId).toBeNull();
  });

  it('逐幅解锁，完成记录可重复写入', () => {
    let progress = emptyProgress(COLORING_TEMPLATES);
    expect(isTemplateUnlocked(COLORING_TEMPLATES, progress, first!.id)).toBe(true);
    expect(isTemplateUnlocked(COLORING_TEMPLATES, progress, second!.id)).toBe(false);
    expect(isTemplateUnlocked(COLORING_TEMPLATES, progress, third!.id)).toBe(false);
    expect(isTemplateUnlocked(COLORING_TEMPLATES, progress, 'missing')).toBe(false);

    progress = recordCompletion(progress, first!.id);
    const again = recordCompletion(progress, first!.id);
    expect(again).toBe(progress);
    expect(isTemplateUnlocked(COLORING_TEMPLATES, progress, second!.id)).toBe(true);
    expect(isTemplateUnlocked(COLORING_TEMPLATES, progress, third!.id)).toBe(false);
  });

  it('记录上次打开的作品与涂色进度', () => {
    const engine = new ColoringEngine(first!);
    engine.paint(first!.targets.findIndex((target) => target >= 0));
    let progress = emptyProgress(COLORING_TEMPLATES);
    progress = updatePictureFills(progress, first!.id, engine.serializeFills());
    progress = rememberPicture(progress, first!.id);
    expect(progress.pictures[first!.id]).toBe(engine.serializeFills());
    expect(progress.selectedId).toBe(first!.id);

    progress = updatePictureFills(progress, first!.id, '.'.repeat(first!.targets.length));
    expect(progress.pictures[first!.id]).toBeUndefined();
    progress = updatePictureFills(progress, first!.id, '');
    expect(progress.pictures[first!.id]).toBeUndefined();
  });

  it('清洗损坏的存储数据并推导完成状态', () => {
    const engine = new ColoringEngine(first!);
    fillAll(engine);
    const completeFills = engine.serializeFills();
    const partialEngine = new ColoringEngine(second!);
    partialEngine.paint(second!.targets.findIndex((target) => target >= 0));

    const sanitized = sanitizeProgress(
      {
        selectedId: third!.id,
        pictures: {
          [first!.id]: completeFills,
          [second!.id]: partialEngine.serializeFills(),
          missing: '1',
          [third!.id]: 'bad',
        },
        completed: ['missing', 7],
      },
      COLORING_TEMPLATES,
    );

    expect(Object.keys(sanitized.pictures).sort()).toEqual([first!.id, second!.id].sort());
    expect(sanitized.completed).toEqual([first!.id]);
    expect(sanitized.selectedId).toBe(first!.id);

    const deduped = sanitizeProgress(
      { completed: [first!.id, first!.id, 'missing'] },
      COLORING_TEMPLATES,
    );
    expect(deduped.completed).toEqual([first!.id]);
  });

  it('保留合法选中项，非法选中项回落到第一幅', () => {
    const progress = sanitizeProgress(
      {
        selectedId: second!.id,
        pictures: {},
        completed: [first!.id],
      },
      COLORING_TEMPLATES,
    );
    expect(progress.selectedId).toBe(second!.id);

    const fallback = sanitizeProgress({ selectedId: third!.id }, COLORING_TEMPLATES);
    expect(fallback.selectedId).toBe(first!.id);
    expect(sanitizeProgress(null, COLORING_TEMPLATES).selectedId).toBe(first!.id);
    expect(sanitizeProgress('nope', COLORING_TEMPLATES).completed).toEqual([]);
  });

  it('完成记录不因清空涂色而丢失', () => {
    const progress = sanitizeProgress({ pictures: {}, completed: [first!.id] }, COLORING_TEMPLATES);
    expect(progress.completed).toEqual([first!.id]);
    expect(isTemplateUnlocked(COLORING_TEMPLATES, progress, second!.id)).toBe(true);
  });

  it('下一幅与图库状态', () => {
    expect(nextTemplateId(COLORING_TEMPLATES, first!.id)).toBe(second!.id);
    expect(nextTemplateId(COLORING_TEMPLATES, COLORING_TEMPLATES.at(-1)!.id)).toBeNull();
    expect(nextTemplateId(COLORING_TEMPLATES, 'missing')).toBeNull();

    let progress = emptyProgress(COLORING_TEMPLATES);
    expect(pictureState(COLORING_TEMPLATES, progress, first!.id)).toBe('new');
    expect(pictureState(COLORING_TEMPLATES, progress, second!.id)).toBe('locked');

    const seed = new ColoringEngine(first!);
    seed.paint(first!.targets.findIndex((target) => target >= 0));
    progress = updatePictureFills(progress, first!.id, seed.serializeFills());
    expect(pictureState(COLORING_TEMPLATES, progress, first!.id)).toBe('started');

    progress = recordCompletion(progress, first!.id);
    expect(pictureState(COLORING_TEMPLATES, progress, first!.id)).toBe('complete');
    expect(pictureState(COLORING_TEMPLATES, progress, second!.id)).toBe('new');
  });

  it('设置只接受布尔值，缺省回填默认项', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({})).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ showNumbers: false, autoPick: true, regionFill: 'yes' })).toEqual({
      showNumbers: false,
      autoPick: true,
      regionFill: false,
    });
    expect(DEFAULT_SETTINGS).toEqual({
      showNumbers: true,
      autoPick: false,
      regionFill: false,
    });
  });
});
