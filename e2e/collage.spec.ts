import { expect, test } from '@playwright/test';
import { downloadBytes, exportDiff, loadDemo, openFresh, pngSize, previewHash } from './helpers';

test.beforeEach(async ({ page }) => openFresh(page));

const selectedPhoto = (page: import('@playwright/test').Page) => page.locator('#cell-asset option:checked');

test('приёмка ТЗ: 4 фото, порядок, кадр, PNG 1200×628, восстановление и совпадение с предпросмотром', async ({ page }) => {
  await loadDemo(page);
  await expect(page.getByTestId('cell')).toHaveCount(4);
  await page.getByTestId('cell').nth(0).click();
  await expect(selectedPhoto(page)).toHaveText('mug.jpg');
  // Поменять порядок: ячейка 1 ↔ 2.
  await page.getByRole('button', { name: 'Поменять с ячейкой 2 →' }).click();
  await expect(page.getByTestId('cell-inspector')).toContainText('Ячейка 2');
  await expect(selectedPhoto(page)).toHaveText('mug.jpg');
  await page.getByTestId('cell').nth(0).click();
  await expect(selectedPhoto(page)).toHaveText('tshirt.jpg');
  // Обрезать одно: ячейка 3 (кроссовки, широкое фото) — приблизить и сдвинуть кадр.
  await page.getByTestId('cell').nth(2).click();
  await page.getByLabel(/Приближение/).fill('1.6');
  await page.getByRole('button', { name: 'Кадр вправо' }).click();
  await page.getByRole('button', { name: 'Кадр вправо' }).click();
  await page.getByLabel('Подпись').fill('Кеды −20%');
  const before = await previewHash(page);

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export').click()]);
  expect(download.suggestedFilename()).toBe('vitrina-1200x628.png');
  expect(pngSize(await downloadBytes(download))).toEqual([1200, 628]);
  expect(await exportDiff(page)).toEqual({ size: '1200x628', diff: 0 });

  await page.waitForTimeout(500); // автосохранение 300 мс
  await page.reload();
  await expect(page.getByTestId('asset')).toHaveCount(4);
  await expect.poll(() => previewHash(page)).toBe(before);
  await page.getByTestId('cell').nth(2).click();
  await expect(page.getByLabel('Подпись')).toHaveValue('Кеды −20%');
  await expect(page.getByLabel(/Приближение/)).toHaveValue('1.6');
  const [again] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export').click()]);
  expect(pngSize(await downloadBytes(again))).toEqual([1200, 628]);
  expect((await exportDiff(page)).diff).toBe(0);
});

test('портретный JPEG с EXIF-поворотом показывается вертикально, повреждённое фото не мешает остальным', async ({ page }) => {
  await loadDemo(page);
  await page.getByRole('button', { name: 'Сложные примеры' }).click();
  await expect(page.getByTestId('import-errors')).toContainText('«broken.jpg» не открылся: файл повреждён или формат не поддерживается браузером');
  const lamp = page.locator('[data-testid="asset"][data-name="lamp-portrait-exif6.jpg"]');
  await expect(lamp).toContainText('600 × 900');
  await expect(page.locator('[data-testid="asset"][data-name="broken.jpg"]')).toContainText('не открылся');
  await expect(page.getByTestId('asset')).toHaveCount(6);
  // Лампа во всю витрину «вписать целиком»: красная метка «верх» должна быть сверху.
  await page.getByLabel('1 большая + 2').check();
  await page.getByTestId('cell').nth(0).click();
  await page.locator('#cell-asset').selectOption({ label: 'lamp-portrait-exif6.jpg' });
  await page.getByLabel('Вписать целиком').check();
  const px = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="preview"]')!;
    const ctx = c.getContext('2d')!;
    const cell = (document.querySelectorAll('[data-testid="cell"]')[0] as HTMLElement).getBoundingClientRect();
    const box = c.getBoundingClientRect();
    const k = c.width / box.width;
    const cx = Math.round((cell.left - box.left + cell.width / 2) * k);
    const top = Math.round((cell.top - box.top) * k) + 10;
    const bottom = Math.round((cell.bottom - box.top) * k) - 10;
    return { top: [...ctx.getImageData(cx, top, 1, 1).data], bottom: [...ctx.getImageData(cx, bottom, 1, 1).data] };
  });
  expect(px.top[0]).toBeGreaterThan(180);
  expect(px.top[1]).toBeLessThan(80);
  expect(px.bottom[0]).toBeLessThan(120);
  // Остальные ячейки работают, экспорт возможен.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export').click()]);
  expect(pngSize(await downloadBytes(download))).toEqual([1200, 628]);
});

test('слишком длинная подпись и пустая ячейка: экспорт останавливается и показывает проблемную ячейку', async ({ page }) => {
  await loadDemo(page);
  await page.getByLabel('6 сеткой').check();
  await page.getByTestId('cell').nth(1).click();
  await page.getByLabel('Подпись').fill('Хлопковая футболка оверсайз с принтом и вышивкой, доставка по всей стране за один день');
  const downloads: string[] = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  await page.getByTestId('export').click();
  const problems = page.getByTestId('problems');
  await expect(problems).toContainText('Ячейка 2: подпись не помещается в 2 строки');
  await expect(problems).toContainText('Ячейка 5: нет фото');
  await expect(problems).toContainText('Ячейка 6: нет фото');
  await expect(page.getByTestId('cell').nth(1)).toHaveClass(/cell--problem/);
  await expect(page.getByTestId('cell-inspector')).toContainText('Ячейка 2');
  expect(downloads).toEqual([]);
  await page.getByLabel('Подпись').fill('Футболка оверсайз');
  await page.getByLabel('4 сеткой').check();
  await expect(page.getByTestId('problems')).toHaveCount(0);
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export').click()]);
  expect(d.suggestedFilename()).toBe('vitrina-1200x628.png');
});

test('размер баннера: квадрат 1080 и свой размер', async ({ page }) => {
  await loadDemo(page);
  await page.getByLabel('Размер баннера').selectOption('1080x1080');
  await expect(page.getByRole('heading', { name: 'Витрина 1080 × 1080' })).toBeVisible();
  let [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export').click()]);
  expect(pngSize(await downloadBytes(d))).toEqual([1080, 1080]);
  await page.getByLabel('Ширина, px').fill('1500');
  await page.getByLabel('Высота, px').fill('500');
  await page.getByRole('button', { name: 'Применить' }).click();
  [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export').click()]);
  expect(pngSize(await downloadBytes(d))).toEqual([1500, 500]);
  expect((await exportDiff(page)).diff).toBe(0);
});

test('файл проекта: сохранить, очистить, открыть — та же витрина', async ({ page }) => {
  await loadDemo(page);
  await page.getByTestId('cell').nth(3).click();
  await page.getByLabel('Подпись').fill('Рюкзак');
  const before = await previewHash(page);
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Сохранить проект в файл' }).click()]);
  expect(d.suggestedFilename()).toBe('vitrina-1200x628.collage.json');
  const bytes = await downloadBytes(d);
  await openFresh(page);
  await expect(page.getByTestId('asset')).toHaveCount(0);
  await page.getByTestId('project-input').setInputFiles({ name: 'p.collage.json', mimeType: 'application/json', buffer: bytes });
  await expect(page.getByTestId('asset')).toHaveCount(4);
  await expect.poll(() => previewHash(page)).toBe(before);
  await page.getByTestId('project-input').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"nope"}') });
  await expect(page.getByTestId('import-errors')).toContainText('Не удалось открыть «x.json»: это не проект витрины');
});

test('неподдерживаемый формат отклоняется по содержимому, а не по расширению', async ({ page }) => {
  await page.getByTestId('file-input').setInputFiles([
    { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('GIF89a……') },
    { name: 'empty.png', mimeType: 'image/png', buffer: Buffer.alloc(0) },
  ]);
  await expect(page.getByTestId('import-errors')).toContainText('«photo.jpg»: поддерживаются JPEG, PNG и WebP');
  await expect(page.getByTestId('import-errors')).toContainText('«empty.png»: пустой файл');
  await expect(page.getByTestId('asset')).toHaveCount(0);
});

test('смена шаблона обратима: 6 → 2 → 6 возвращает фото и подписи ячеек 3–6', async ({ page }) => {
  await loadDemo(page);
  await page.getByLabel('6 сеткой').check();
  await page.getByTestId('cell').nth(3).click();
  await page.getByLabel('Подпись').fill('Четвёртая');
  await page.getByLabel('2 рядом').check();
  await expect(page.getByTestId('cell')).toHaveCount(2);
  await page.waitForTimeout(500);
  await page.reload();
  await expect(page.getByTestId('cell')).toHaveCount(2);
  await page.getByLabel('6 сеткой').check();
  await page.getByTestId('cell').nth(3).click();
  await expect(page.getByLabel('Подпись')).toHaveValue('Четвёртая');
  await expect(page.locator('#cell-asset option:checked')).toHaveText('backpack.png');
});
