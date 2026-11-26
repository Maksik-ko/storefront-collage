// Модуль layout-editor: модель композиции и операции над ней. Ячейки заданы в пикселях итогового баннера.
// Шаблон даёт геометрию ячеек; содержимое (фото, кадр, подпись) живёт по индексу и переносится при смене
// шаблона, размера, отступов. Порядок меняется перестановкой содержимого, геометрия остаётся у шаблона.

export type FitMode = 'fill' | 'fit';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CellContent {
  assetId: string | null;
  fit: FitMode;
  /** Смещение кадра −1…1 по каждой оси: доля от выступающей части (0 — по центру). */
  offsetX: number;
  offsetY: number;
  /** Дополнительное приближение ≥ 1 поверх «заполнить». */
  zoom: number;
  caption: string;
}

export interface Layout {
  version: 1;
  width: number;
  height: number;
  templateId: TemplateId;
  background: string;
  gap: number;
  padding: number;
  captionSize: number;
  captionColor: string;
  captionBand: string;
  cells: CellContent[];
}

export type TemplateId = 't2-cols' | 't2-rows' | 't3-hero' | 't3-cols' | 't4-grid' | 't4-hero' | 't5-mix' | 't6-grid';

export const TEMPLATES: Array<{ id: TemplateId; label: string; count: number }> = [
  { id: 't2-cols', label: '2 рядом', count: 2 },
  { id: 't2-rows', label: '2 друг над другом', count: 2 },
  { id: 't3-hero', label: '1 большая + 2', count: 3 },
  { id: 't3-cols', label: '3 в ряд', count: 3 },
  { id: 't4-grid', label: '4 сеткой', count: 4 },
  { id: 't4-hero', label: '1 большая + 3', count: 4 },
  { id: 't5-mix', label: '2 + 3', count: 5 },
  { id: 't6-grid', label: '6 сеткой', count: 6 },
];

export const SIZES = [
  { w: 1200, h: 628, label: '1200 × 628 — баннер для сайта и соцсетей' },
  { w: 1080, h: 1080, label: '1080 × 1080 — квадрат' },
  { w: 1080, h: 1350, label: '1080 × 1350 — пост 4:5' },
  { w: 1920, h: 1080, label: '1920 × 1080 — широкий' },
];

export const MIN_SIDE = 200;
export const MAX_SIDE = 4096;

export function templateCount(id: TemplateId): number {
  return TEMPLATES.find((t) => t.id === id)?.count ?? 4;
}

/** Делит отрезок длины total на n частей с промежутком gap; целые пиксели, остаток — последним частям. */
function split(start: number, total: number, n: number, gap: number): Array<[number, number]> {
  const free = total - gap * (n - 1);
  const base = Math.floor(free / n);
  const extra = free - base * n;
  const out: Array<[number, number]> = [];
  let pos = start;
  for (let i = 0; i < n; i++) {
    const len = base + (n - i <= extra ? 1 : 0);
    out.push([pos, len]);
    pos += len + gap;
  }
  return out;
}

const grid = (x: number, y: number, w: number, h: number, cols: number, rows: number, gap: number): Rect[] => {
  const cs = split(x, w, cols, gap);
  const rs = split(y, h, rows, gap);
  return rs.flatMap(([ry, rh]) => cs.map(([cx, cw]) => ({ x: cx, y: ry, w: cw, h: rh })));
};

/** Геометрия ячеек шаблона в координатах баннера. */
export function templateRects(id: TemplateId, width: number, height: number, gap: number, padding: number): Rect[] {
  const x = padding;
  const y = padding;
  const w = width - 2 * padding;
  const h = height - 2 * padding;
  const landscape = w >= h;
  switch (id) {
    case 't2-cols':
      return grid(x, y, w, h, 2, 1, gap);
    case 't2-rows':
      return grid(x, y, w, h, 1, 2, gap);
    case 't3-cols':
      return landscape ? grid(x, y, w, h, 3, 1, gap) : grid(x, y, w, h, 1, 3, gap);
    case 't3-hero': {
      if (landscape) {
        const [[ax, aw], [bx, bw]] = split(x, w, 2, gap);
        return [{ x: ax, y, w: aw, h }, ...grid(bx, y, bw, h, 1, 2, gap)];
      }
      const [[ay, ah], [by, bh]] = split(y, h, 2, gap);
      return [{ x, y: ay, w, h: ah }, ...grid(x, by, w, bh, 2, 1, gap)];
    }
    case 't4-grid':
      return grid(x, y, w, h, 2, 2, gap);
    case 't4-hero': {
      if (landscape) {
        const [[ax, aw], [bx, bw]] = split(x, w, 2, gap);
        return [{ x: ax, y, w: aw, h }, ...grid(bx, y, bw, h, 1, 3, gap)];
      }
      const [[ay, ah], [by, bh]] = split(y, h, 2, gap);
      return [{ x, y: ay, w, h: ah }, ...grid(x, by, w, bh, 3, 1, gap)];
    }
    case 't5-mix': {
      const [[ty, th], [by, bh]] = split(y, h, 2, gap);
      return [...grid(x, ty, w, th, 2, 1, gap), ...grid(x, by, w, bh, 3, 1, gap)];
    }
    case 't6-grid':
      return landscape ? grid(x, y, w, h, 3, 2, gap) : grid(x, y, w, h, 2, 3, gap);
  }
}

export function emptyCell(): CellContent {
  return { assetId: null, fit: 'fill', offsetX: 0, offsetY: 0, zoom: 1, caption: '' };
}

export function newLayout(): Layout {
  return {
    version: 1,
    width: 1200,
    height: 628,
    templateId: 't4-grid',
    background: '#ffffff',
    gap: 12,
    padding: 16,
    captionSize: 26,
    captionColor: '#ffffff',
    captionBand: 'rgba(0,0,0,0.55)',
    cells: Array.from({ length: 4 }, emptyCell),
  };
}

export function rectsOf(l: Layout): Rect[] {
  return templateRects(l.templateId, l.width, l.height, l.gap, l.padding);
}

export const MAX_CELLS = 6;

/**
 * Смена шаблона: содержимое сохраняется по порядку. Ячейки сверх числа в шаблоне не удаляются,
 * а хранятся скрытыми (их не рисует render и не проверяет validateLayout): переход 6 → 2 → 6
 * возвращает фото, кадр и подписи ячеек 3–6 (раунд 1).
 */
export function withTemplate(l: Layout, templateId: TemplateId): Layout {
  const n = templateCount(templateId);
  const cells = l.cells.slice(0, MAX_CELLS);
  while (cells.length < n) cells.push(emptyCell());
  return { ...l, templateId, cells };
}

export function visibleCells(l: Layout): CellContent[] {
  return l.cells.slice(0, templateCount(l.templateId));
}

export function moveCell(l: Layout, from: number, to: number): Layout {
  const n = templateCount(l.templateId);
  if (from === to || from < 0 || to < 0 || from >= n || to >= n) return l;
  const cells = [...l.cells];
  [cells[from], cells[to]] = [cells[to], cells[from]];
  return { ...l, cells };
}

export function patchCell(l: Layout, i: number, patch: Partial<CellContent>): Layout {
  return { ...l, cells: l.cells.map((c, k) => (k === i ? { ...c, ...patch } : c)) };
}

/** Замена фото: геометрия ячейки (шаблон, место) и подпись остаются, кадр сбрасывается к центру. */
export function replaceAsset(l: Layout, i: number, assetId: string | null): Layout {
  return patchCell(l, i, { assetId, offsetX: 0, offsetY: 0, zoom: 1 });
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function clampSize(v: number): number {
  return clamp(Math.round(v), MIN_SIDE, MAX_SIDE);
}

export function maxGap(l: Pick<Layout, 'width' | 'height'>): number {
  return Math.floor(Math.min(l.width, l.height) / 8);
}
