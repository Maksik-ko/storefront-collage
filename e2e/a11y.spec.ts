import { expect, test } from '@playwright/test';
import { loadDemo, openFresh, previewHash } from './helpers';

for (const width of [360, 320]) {
  test(`узкий экран ${width} px: без прокрутки вбок, настройки ячейки сразу под витриной`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await openFresh(page);
    await loadDemo(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const y = await page.evaluate(() => {
      const top = (s: string) => Math.round(document.querySelector(s)!.getBoundingClientRect().top + scrollY);
      const bottom = (s: string) => Math.round(document.querySelector(s)!.getBoundingClientRect().bottom + scrollY);
      return { stageBottom: bottom('.stage'), inspector: top('[data-testid="cell-inspector"]') };
    });
    // До раунда 3 настройки ячейки были на 2 134 px — в трёх экранах от витрины.
    expect(y.inspector - y.stageBottom).toBeLessThan(250);
  });
}

test('с клавиатуры: выбрать ячейку и сдвинуть кадр стрелками', async ({ page }) => {
  await openFresh(page);
  await loadDemo(page);
  const cell = page.getByTestId('cell').nth(2);
  await cell.focus();
  await page.keyboard.press('Enter');
  await expect(cell).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('cell-inspector')).toContainText('Ячейка 3');
  const before = await previewHash(page);
  // Кроссовки шире ячейки по пропорциям: выступ только по вертикали, поэтому вверх-вниз.
  await page.keyboard.press('Shift+ArrowUp');
  await expect.poll(() => previewHash(page)).not.toBe(before);
  await page.keyboard.press('Shift+ArrowDown');
  await expect.poll(() => previewHash(page)).toBe(before);
});

test('перетаскивание: фото на ячейку, ячейка на ячейку, кадр мышью', async ({ page }) => {
  await openFresh(page);
  await loadDemo(page);
  await page.getByTestId('cell').nth(0).click();
  await expect(page.locator('#cell-asset option:checked')).toHaveText('mug.jpg');
  // Ручка номера ячейки 1 → ячейка 4: содержимое меняется местами.
  await page.getByTestId('cell').nth(0).locator('.cell__num').dragTo(page.getByTestId('cell').nth(3));
  await page.getByTestId('cell').nth(3).click();
  await expect(page.locator('#cell-asset option:checked')).toHaveText('mug.jpg');
  await page.getByTestId('cell').nth(0).click();
  await expect(page.locator('#cell-asset option:checked')).toHaveText('backpack.png');
  // Миниатюра → ячейка.
  await page.locator('[data-testid="asset"][data-name="tshirt.jpg"]').dragTo(page.getByTestId('cell').nth(0));
  await expect(page.locator('#cell-asset option:checked')).toHaveText('tshirt.jpg');
  // Кадр мышью: тянем фото внутри ячейки 1 (футболка квадратная, ячейка широкая — выступ по вертикали).
  const before = await previewHash(page);
  const box = (await page.getByTestId('cell').nth(0).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 40, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => previewHash(page)).not.toBe(before);
});

test('свой размер вне пределов исправляется с сообщением, кнопки не ниже 44 px', async ({ page }) => {
  await openFresh(page);
  await loadDemo(page);
  await page.getByLabel('Ширина, px').fill('100');
  await page.getByLabel('Высота, px').fill('9000');
  await page.getByRole('button', { name: 'Применить' }).click();
  await expect(page.getByTestId('size-note')).toHaveText('Размер исправлен на 200 × 4096: каждая сторона от 200 до 4096 px');
  await expect(page.getByRole('heading', { name: 'Витрина 200 × 4096' })).toBeVisible();
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('button')]
      .filter((b) => b.offsetParent && !b.classList.contains('cell') && !b.classList.contains('linkbtn'))
      .map((b) => ({ t: b.textContent, h: b.getBoundingClientRect().height }))
      .filter((b) => b.h < 44),
  );
  expect(small).toEqual([]);
});
