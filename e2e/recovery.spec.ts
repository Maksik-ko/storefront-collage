import { expect, test } from '@playwright/test';
import { exportDiff, loadDemo, openFresh, previewHash } from './helpers';

test('два импорта подряд: все фото открыты и видны, ни одно не теряется', async ({ page }) => {
  await openFresh(page);
  const demo = page.getByRole('button', { name: '4 демофото' });
  await demo.click();
  await demo.click();
  await expect(page.getByTestId('asset')).toHaveCount(8);
  await expect(page.locator('[data-testid="asset"].thumb--broken')).toHaveCount(0);
  // Все четыре ячейки с фото: экспорт без замечаний.
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export').click()]);
  expect(d.suggestedFilename()).toBe('vitrina-1200x628.png');
  await page.reload();
  await expect(page.getByTestId('asset')).toHaveCount(8);
  await expect(page.locator('[data-testid="asset"].thumb--broken')).toHaveCount(0);
});

test('перезагрузка сразу после правки, до автосохранения, не теряет композицию', async ({ page }) => {
  await openFresh(page);
  await loadDemo(page);
  await page.waitForTimeout(500);
  await page.getByTestId('cell').nth(1).click();
  await page.getByLabel('Подпись').fill('Скидка');
  const before = await previewHash(page);
  await page.reload(); // 300 мс автосохранения не прошли — выручает копия на pagehide
  await expect.poll(() => previewHash(page)).toBe(before);
  await page.getByTestId('cell').nth(1).click();
  await expect(page.getByLabel('Подпись')).toHaveValue('Скидка');
});

test('удалённое фото освобождает ячейку, экспорт показывает её как пустую', async ({ page }) => {
  await openFresh(page);
  await loadDemo(page);
  await page.getByRole('button', { name: 'Удалить фото «sneakers.webp»' }).click();
  await expect(page.getByTestId('asset')).toHaveCount(3);
  await page.getByTestId('export').click();
  await expect(page.getByTestId('problems')).toHaveText('Ячейка 3: нет фото');
  await page.reload();
  await expect(page.getByTestId('asset')).toHaveCount(3);
});

test('IndexedDB недоступна: предупреждение, работа и экспорт продолжаются', async ({ page }) => {
  await page.addInitScript(() => {
    indexedDB.open = (() => {
      throw new DOMException('denied', 'SecurityError');
    }) as IDBFactory['open'];
  });
  await page.goto('./');
  await expect(page.getByRole('alert').filter({ hasText: 'Хранилище браузера недоступно' })).toBeVisible();
  await page.getByRole('button', { name: '4 демофото' }).click();
  await expect(page.getByTestId('asset')).toHaveCount(4);
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export').click()]);
  expect(d.suggestedFilename()).toBe('vitrina-1200x628.png');
  expect((await exportDiff(page)).diff).toBe(0);
});
