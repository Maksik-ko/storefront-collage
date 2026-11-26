import { rectsOf, type CellContent, type Layout, type Rect } from './layout-editor';

// Модуль canvas-renderer: render(layout, assets, size) → canvas. Один порядок отрисовки для предпросмотра
// и для PNG: фон → фото каждой ячейки (обрезка по рамке) → подписи. Геометрия кадра — placeImage.

export interface Drawable {
  width: number;
  height: number;
  source: CanvasImageSource;
}

export interface Placement {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  /** Сколько изображение выступает за рамку по каждой оси (для перетаскивания кадра). */
  overflowX: number;
  overflowY: number;
}

/**
 * «Заполнить»: масштаб = больший из (ширина рамки / ширина фото, высота рамки / высота фото), умноженный на zoom,
 * выступающие части обрезаются рамкой, смещение пользователя сдвигает фото в пределах выступа.
 * «Вписать»: меньший из масштабов, фото целиком по центру (zoom и смещение тоже работают).
 */
export function placeImage(cell: Rect, imgW: number, imgH: number, c: Pick<CellContent, 'fit' | 'offsetX' | 'offsetY' | 'zoom'>): Placement {
  const sx = cell.w / imgW;
  const sy = cell.h / imgH;
  const scale = (c.fit === 'fill' ? Math.max(sx, sy) : Math.min(sx, sy)) * Math.max(1, c.zoom);
  const dw = imgW * scale;
  const dh = imgH * scale;
  const overflowX = Math.max(0, dw - cell.w);
  const overflowY = Math.max(0, dh - cell.h);
  const ox = Math.max(-1, Math.min(1, c.offsetX));
  const oy = Math.max(-1, Math.min(1, c.offsetY));
  return {
    dx: cell.x + (cell.w - dw) / 2 + (ox * overflowX) / 2,
    dy: cell.y + (cell.h - dh) / 2 + (oy * overflowY) / 2,
    dw,
    dh,
    overflowX,
    overflowY,
  };
}

export interface CaptionLayout {
  lines: string[];
  overflow: boolean;
}

export const MAX_CAPTION_LINES = 2;

/** Перенос подписи по словам в ширину; слова длиннее строки режутся. Больше maxLines — overflow. */
export function wrapCaption(text: string, maxWidth: number, measure: (s: string) => number, maxLines = MAX_CAPTION_LINES): CaptionLayout {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  const push = (s: string) => lines.push(s);
  for (let w of words) {
    while (measure(w) > maxWidth && w.length > 1) {
      let cut = w.length - 1;
      while (cut > 1 && measure(w.slice(0, cut)) > maxWidth) cut--;
      if (line) {
        push(line);
        line = '';
      }
      push(w.slice(0, cut));
      w = w.slice(cut);
    }
    const candidate = line ? `${line} ${w}` : w;
    if (measure(candidate) <= maxWidth) line = candidate;
    else {
      push(line);
      line = w;
    }
  }
  if (line) push(line);
  if (lines.length <= maxLines) return { lines, overflow: false };
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1];
  while (last && measure(`${last}…`) > maxWidth) last = last.slice(0, -1);
  kept[maxLines - 1] = `${last}…`;
  return { lines: kept, overflow: true };
}

export function captionFont(size: number): string {
  return `600 ${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
}

export function captionGeometry(cell: Rect, size: number) {
  const padX = Math.round(size * 0.6);
  return { padX, maxWidth: Math.max(10, cell.w - 2 * padX), lineHeight: Math.round(size * 1.25), padY: Math.round(size * 0.4) };
}

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function drawLayout(ctx: Ctx2D, layout: Layout, assets: Map<string, Drawable>): void {
  const rects = rectsOf(layout);
  ctx.save();
  ctx.fillStyle = layout.background;
  ctx.fillRect(0, 0, layout.width, layout.height);
  rects.forEach((r, i) => {
    const c = layout.cells[i];
    const a = c?.assetId ? assets.get(c.assetId) : undefined;
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    if (a) {
      const p = placeImage(r, a.width, a.height, c);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(a.source, p.dx, p.dy, p.dw, p.dh);
    } else {
      ctx.fillStyle = 'rgba(0,0,0,0.06)';
      ctx.fillRect(r.x, r.y, r.w, r.h);
    }
    ctx.restore();
  });
  // Подписи — после всех фото, тем же порядком, что и в PNG.
  ctx.font = captionFont(layout.captionSize);
  ctx.textBaseline = 'alphabetic';
  rects.forEach((r, i) => {
    const text = layout.cells[i]?.caption ?? '';
    if (!text.trim()) return;
    const g = captionGeometry(r, layout.captionSize);
    const { lines } = wrapCaption(text, g.maxWidth, (s) => ctx.measureText(s).width);
    const bandH = lines.length * g.lineHeight + 2 * g.padY;
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    ctx.fillStyle = layout.captionBand;
    ctx.fillRect(r.x, r.y + r.h - bandH, r.w, bandH);
    ctx.fillStyle = layout.captionColor;
    lines.forEach((ln, k) => {
      ctx.fillText(ln, r.x + g.padX, r.y + r.h - bandH + g.padY + (k + 1) * g.lineHeight - Math.round(layout.captionSize * 0.28));
    });
    ctx.restore();
  });
  ctx.restore();
}

/** Контракт ТЗ: render(layout, assets, size) → canvas. size переопределяет размер макета, если задан. */
export function render(layout: Layout, assets: Map<string, Drawable>, size?: { width: number; height: number }, target?: HTMLCanvasElement): HTMLCanvasElement {
  const l = size ? { ...layout, width: size.width, height: size.height } : layout;
  const canvas = target ?? document.createElement('canvas');
  if (canvas.width !== l.width) canvas.width = l.width;
  if (canvas.height !== l.height) canvas.height = l.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D недоступен');
  drawLayout(ctx, l, assets);
  return canvas;
}

export interface Problem {
  cell: number;
  kind: 'empty' | 'broken' | 'caption';
  message: string;
}

/** Проверка композиции перед экспортом: пустые ячейки, неоткрывшиеся фото, подписи, которые не помещаются. */
export function validateLayout(layout: Layout, assets: Map<string, Drawable>, broken: Set<string>, measure: (font: string, s: string) => number): Problem[] {
  const rects = rectsOf(layout);
  const out: Problem[] = [];
  rects.forEach((r, i) => {
    const c = layout.cells[i];
    const n = i + 1;
    if (!c?.assetId) out.push({ cell: i, kind: 'empty', message: `Ячейка ${n}: нет фото` });
    else if (broken.has(c.assetId) || !assets.has(c.assetId)) out.push({ cell: i, kind: 'broken', message: `Ячейка ${n}: фото не открылось, замените его` });
    if (c?.caption.trim()) {
      const g = captionGeometry(r, layout.captionSize);
      const font = captionFont(layout.captionSize);
      const w = wrapCaption(c.caption, g.maxWidth, (s) => measure(font, s));
      const bandH = w.lines.length * g.lineHeight + 2 * g.padY;
      if (w.overflow) out.push({ cell: i, kind: 'caption', message: `Ячейка ${n}: подпись не помещается в ${MAX_CAPTION_LINES} строки — сократите её или уменьшите шрифт` });
      else if (bandH > r.h * 0.6) out.push({ cell: i, kind: 'caption', message: `Ячейка ${n}: подпись закрывает больше половины фото — уменьшите шрифт` });
    }
  });
  return out;
}
