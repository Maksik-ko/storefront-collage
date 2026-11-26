import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Download, type Page } from '@playwright/test';

export const HEADING = 'Сборщик витрин';

export async function openFresh(page: Page): Promise<void> {
  await page.goto('./');
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise<void>((resolve) => {
      const r = indexedDB.deleteDatabase('storefront-collage');
      r.onsuccess = r.onerror = r.onblocked = () => resolve();
    });
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: HEADING })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Добавить фото' })).toBeEnabled();
}

export async function loadDemo(page: Page): Promise<void> {
  await page.getByRole('button', { name: '4 демофото' }).click();
  await expect(page.getByTestId('asset')).toHaveCount(4);
}

/** Скачанный файл — во временную папку с латинским путём (путь test-results содержит кириллицу). */
export async function downloadBytes(d: Download): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'sfc-e2e-'));
  const p = join(dir, 'out.bin');
  await d.saveAs(p);
  return readFile(p);
}

export function pngSize(b: Buffer): [number, number] {
  expect(b.subarray(1, 4).toString('latin1')).toBe('PNG');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

/** Хэш пикселей предпросмотра. */
export function previewHash(page: Page): Promise<string> {
  return page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="preview"]')!;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let h = 2166136261;
    for (let i = 0; i < d.length; i += 7) h = Math.imul(h ^ d[i], 16777619) >>> 0;
    return `${c.width}x${c.height}:${h.toString(16)}`;
  });
}

/** Число различающихся байт между предпросмотром и последним экспортированным PNG. */
export function exportDiff(page: Page): Promise<{ size: string; diff: number }> {
  return page.evaluate(async () => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="preview"]')!;
    const a = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    const blob = (window as unknown as { __sfcLastExport: Blob }).__sfcLastExport;
    const bmp = await createImageBitmap(blob);
    const t = document.createElement('canvas');
    t.width = bmp.width;
    t.height = bmp.height;
    const ctx = t.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0);
    const b = ctx.getImageData(0, 0, t.width, t.height).data;
    let diff = 0;
    for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) diff++;
    return { size: `${bmp.width}x${bmp.height}`, diff };
  });
}

export const cellAsset = (page: Page, i: number) =>
  page.evaluate((k) => (document.querySelectorAll('[data-testid="cell"]')[k] as HTMLElement).getAttribute('aria-label'), i);
