import { describe, expect, it } from 'vitest';
import { placeImage, validateLayout, wrapCaption, type Drawable } from './canvas-renderer';
import { checkFile, fitWithin, sniffType } from './image-import';
import { moveCell, newLayout, patchCell, rectsOf, replaceAsset, templateRects, TEMPLATES, withTemplate } from './layout-editor';
import { normalizeLayout } from './project-store';

const measure = (s: string) => s.length * 10; // моноширинная модель: 10 px на символ

describe('шаблоны и координаты баннера', () => {
  it('ячейки любого шаблона внутри баннера, без наложений, с заданными отступами', () => {
    for (const [W, H] of [
      [1200, 628],
      [1080, 1350],
      [1080, 1080],
    ])
      for (const t of TEMPLATES) {
        const rs = templateRects(t.id, W, H, 12, 16);
        expect(rs).toHaveLength(t.count);
        for (const r of rs) {
          expect(r.x).toBeGreaterThanOrEqual(16);
          expect(r.y).toBeGreaterThanOrEqual(16);
          expect(r.x + r.w).toBeLessThanOrEqual(W - 16);
          expect(r.y + r.h).toBeLessThanOrEqual(H - 16);
          expect(Number.isInteger(r.x + r.y + r.w + r.h)).toBe(true);
        }
        for (let i = 0; i < rs.length; i++)
          for (let j = i + 1; j < rs.length; j++) {
            const a = rs[i];
            const b = rs[j];
            const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
            expect(overlap, `${t.id} ${i}/${j}`).toBe(false);
          }
      }
  });

  it('сетка 2×2 на 1200×628: точные прямоугольники', () => {
    expect(templateRects('t4-grid', 1200, 628, 12, 16)).toEqual([
      { x: 16, y: 16, w: 578, h: 292 },
      { x: 606, y: 16, w: 578, h: 292 },
      { x: 16, y: 320, w: 578, h: 292 },
      { x: 606, y: 320, w: 578, h: 292 },
    ]);
  });
});

describe('кадрирование «заполнить»', () => {
  const cell = { x: 100, y: 50, w: 400, h: 200 };
  it('масштаб — больший из двух, выступ поровну, смещение в пределах выступа', () => {
    // Фото 1000×1000 в рамку 400×200: масштаб max(0,4; 0,2) = 0,4 → 400×400, выступ по вертикали 200.
    const p = placeImage(cell, 1000, 1000, { fit: 'fill', offsetX: 0, offsetY: 0, zoom: 1 });
    expect(p).toEqual({ dx: 100, dy: -50, dw: 400, dh: 400, overflowX: 0, overflowY: 200 });
    const top = placeImage(cell, 1000, 1000, { fit: 'fill', offsetX: 0, offsetY: 1, zoom: 1 });
    expect(top.dy).toBe(50); // верхний край фото у верхнего края рамки
    const bottom = placeImage(cell, 1000, 1000, { fit: 'fill', offsetX: 0, offsetY: -1, zoom: 1 });
    expect(bottom.dy + bottom.dh).toBe(250);
    expect(placeImage(cell, 1000, 1000, { fit: 'fill', offsetX: 0, offsetY: 5, zoom: 1 }).dy).toBe(50); // за пределами — ограничено
  });
  it('фото всегда покрывает рамку при любом смещении и приближении', () => {
    for (const [w, h] of [
      [600, 900],
      [1400, 800],
      [100, 2000],
    ])
      for (const ox of [-1, -0.3, 0, 1])
        for (const zoom of [1, 1.7, 3]) {
          const p = placeImage(cell, w, h, { fit: 'fill', offsetX: ox, offsetY: -ox, zoom });
          expect(p.dx).toBeLessThanOrEqual(cell.x + 1e-9);
          expect(p.dy).toBeLessThanOrEqual(cell.y + 1e-9);
          expect(p.dx + p.dw).toBeGreaterThanOrEqual(cell.x + cell.w - 1e-9);
          expect(p.dy + p.dh).toBeGreaterThanOrEqual(cell.y + cell.h - 1e-9);
        }
  });
  it('«вписать» — меньший масштаб, фото целиком', () => {
    const p = placeImage(cell, 600, 900, { fit: 'fit', offsetX: 0, offsetY: 0, zoom: 1 });
    expect(p.dh).toBe(200);
    expect(p.dw).toBeCloseTo(133.33, 1);
    expect(p.dx).toBeCloseTo(100 + (400 - 133.33) / 2, 1);
  });
});

describe('подписи', () => {
  it('перенос по словам, длинное слово режется, больше двух строк — многоточие и признак', () => {
    expect(wrapCaption('Кружка керамика', 100, measure)).toEqual({ lines: ['Кружка', 'керамика'], overflow: false });
    expect(wrapCaption('Суперсверхдлинноеслово', 100, measure).lines[0]).toHaveLength(10);
    const w = wrapCaption('Очень длинная подпись к товару, которая никак не помещается в две строки', 120, measure);
    expect(w.overflow).toBe(true);
    expect(w.lines).toHaveLength(2);
    expect(w.lines[1].endsWith('…')).toBe(true);
    expect(measure(w.lines[1])).toBeLessThanOrEqual(120);
  });
});

describe('редактор и проверка композиции', () => {
  const assets = new Map<string, Drawable>([
    ['a', { width: 100, height: 100, source: null as unknown as CanvasImageSource }],
    ['b', { width: 100, height: 100, source: null as unknown as CanvasImageSource }],
  ]);
  it('смена шаблона сохраняет содержимое по порядку, перестановка меняет местами', () => {
    let l = newLayout();
    l = replaceAsset(l, 0, 'a');
    l = patchCell(l, 0, { offsetX: 0.5, caption: 'Кружка' });
    l = replaceAsset(l, 1, 'b');
    l = moveCell(l, 0, 1);
    expect(l.cells[1]).toMatchObject({ assetId: 'a', offsetX: 0.5, caption: 'Кружка' });
    expect(l.cells[0].assetId).toBe('b');
    const six = withTemplate(l, 't6-grid');
    expect(six.cells).toHaveLength(6);
    expect(six.cells[1].assetId).toBe('a');
    const two = withTemplate(six, 't2-cols');
    expect(two.cells.slice(0, 2).map((c) => c.assetId)).toEqual(['b', 'a']);
    // Раунд 1: 6 → 2 → 6 не теряет содержимое скрытых ячеек.
    const filled = patchCell(replaceAsset(six, 4, 'a'), 4, { caption: 'Пятая', offsetX: -0.4 });
    const back = withTemplate(withTemplate(filled, 't2-cols'), 't6-grid');
    expect(back.cells[4]).toMatchObject({ assetId: 'a', caption: 'Пятая', offsetX: -0.4 });
    expect(moveCell(withTemplate(filled, 't2-cols'), 0, 4)).toEqual(withTemplate(filled, 't2-cols')); // скрытые не переставляются
  });
  it('замена фото сохраняет геометрию ячейки и подпись, кадр к центру', () => {
    let l = patchCell(replaceAsset(newLayout(), 2, 'a'), 2, { offsetY: -0.8, zoom: 2, caption: 'Лампа' });
    const before = rectsOf(l)[2];
    l = replaceAsset(l, 2, 'b');
    expect(rectsOf(l)[2]).toEqual(before);
    expect(l.cells[2]).toMatchObject({ assetId: 'b', offsetY: 0, zoom: 1, caption: 'Лампа' });
  });
  it('пустая ячейка, неоткрывшееся фото и слишком длинная подпись — проблемы с номером ячейки', () => {
    let l = newLayout();
    l = replaceAsset(l, 0, 'a');
    l = replaceAsset(l, 1, 'broken');
    l = replaceAsset(l, 2, 'b');
    l = patchCell(l, 2, { caption: 'слово '.repeat(60) });
    const problems = validateLayout(l, assets, new Set(['broken']), (_f, s) => measure(s));
    expect(problems.map((p) => [p.cell, p.kind])).toEqual([
      [1, 'broken'],
      [2, 'caption'],
      [3, 'empty'],
    ]);
  });
});

describe('импорт и данные', () => {
  it('формат по сигнатуре, а не по расширению', () => {
    expect(sniffType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]))).toBe('image/png');
    expect(sniffType(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffType(new TextEncoder().encode('GIF89a'))).toBeNull();
    expect(checkFile('x.gif', 10, new TextEncoder().encode('GIF89a'))).toMatchObject({ ok: false });
    expect(checkFile('big.jpg', 30 * 1024 * 1024, new Uint8Array([0xff, 0xd8, 0xff]))).toMatchObject({ ok: false });
    expect(fitWithin(8000, 6000)).toEqual({ width: 4096, height: 3072 });
  });
  it('нормализация композиции из хранилища', () => {
    const l = normalizeLayout({ width: 99999, height: 50, templateId: 'zzz', background: 'red', cells: [{ assetId: 'a', offsetX: 9, zoom: 0 }, 'x'] });
    expect(l).toMatchObject({ width: 4096, height: 200, templateId: 't4-grid', background: '#ffffff' });
    expect(l.cells).toHaveLength(4);
    expect(l.cells[0]).toMatchObject({ assetId: 'a', offsetX: 1, zoom: 1 });
    expect(l.gap).toBeLessThanOrEqual(25);
  });
});
