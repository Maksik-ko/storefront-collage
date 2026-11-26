import { expect, test, type Page } from '@playwright/test';
import { loadDemo, openFresh } from './helpers';

// Замер раунда 4: сдвиг кадра стрелкой (keydown → кадр) на демо 1200×628 и на 6 фото 4000×3000
// в баннере 1920×1080; импорт больших фото. Строки PERF201 — в отчёт.

async function bigJpegs(page: Page, n: number): Promise<Buffer[]> {
  const list = await page.evaluate(async (count) => {
    const out: string[] = [];
    for (let k = 0; k < count; k++) {
      const c = document.createElement('canvas');
      c.width = 4000;
      c.height = 3000;
      const ctx = c.getContext('2d')!;
      const g = ctx.createLinearGradient(0, 0, 4000, 3000);
      g.addColorStop(0, `hsl(${k * 60}, 70%, 60%)`);
      g.addColorStop(1, `hsl(${k * 60 + 40}, 70%, 30%)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 4000, 3000);
      for (let i = 0; i < 400; i++) {
        ctx.fillStyle = `hsla(${(i * 37) % 360}, 80%, 50%, 0.5)`;
        ctx.fillRect((i * 97) % 4000, (i * 53) % 3000, 120, 120);
      }
      const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.85));
      const buf = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      out.push(btoa(s));
    }
    return out;
  }, n);
  return list.map((b) => Buffer.from(b, 'base64'));
}

async function panLatency(page: Page, cellIndex: number) {
  return page.evaluate(async (i) => {
    const cell = document.querySelectorAll<HTMLElement>('[data-testid="cell"]')[i];
    cell.focus();
    cell.click();
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50)));
    let long = 0;
    const po = new PerformanceObserver((l) => l.getEntries().forEach((e) => (long = Math.max(long, e.duration))));
    po.observe({ type: 'longtask' });
    const lat: number[] = [];
    for (let k = 0; k < 30; k++) {
      const t0 = performance.now();
      cell.dispatchEvent(new KeyboardEvent('keydown', { key: k % 2 ? 'ArrowUp' : 'ArrowDown', bubbles: true }));
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      lat.push(performance.now() - t0);
    }
    po.disconnect();
    lat.sort((a, b) => a - b);
    return { median: Math.round(lat[15] * 10) / 10, p90: Math.round(lat[27] * 10) / 10, longestTaskMs: Math.round(long) };
  }, cellIndex);
}

test('сдвиг кадра и импорт: демо и 6 фото 4000×3000', async ({ page }) => {
  test.setTimeout(180_000);
  await openFresh(page);
  await loadDemo(page);
  console.log('PERF201', JSON.stringify({ case: 'демо 1200×628, 4 фото', ...(await panLatency(page, 2)) }));

  await page.getByLabel('6 сеткой').check();
  await page.getByLabel('Размер баннера').selectOption('1920x1080');
  for (const name of ['mug.jpg', 'tshirt.jpg', 'sneakers.webp', 'backpack.png'])
    await page.getByRole('button', { name: `Удалить фото «${name}»` }).click();
  const files = await bigJpegs(page, 6);
  const t0 = Date.now();
  await page.getByTestId('file-input').setInputFiles(files.map((buffer, i) => ({ name: `big-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer })));
  await expect(page.getByTestId('asset')).toHaveCount(6);
  await page.getByTestId('cell').nth(0).click();
  await expect(page.locator('#cell-asset option:checked')).toHaveText('big-1.jpg');
  const importMs = Date.now() - t0;
  console.log('PERF201', JSON.stringify({ case: 'импорт 6 × 4000×3000', importMs, totalMB: +(files.reduce((s, b) => s + b.length, 0) / 1048576).toFixed(1) }));
  const big = await panLatency(page, 0);
  console.log('PERF201', JSON.stringify({ case: '1920×1080, 6 фото 4000×3000', ...big }));
  expect(big.median).toBeLessThan(200);
});
