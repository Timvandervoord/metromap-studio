/**
 * @fileoverview The application style (design-system.css) stays off the map, and the editor fits a phone.
 */
import { test, expect, openEditor } from './helpers.js';

test('the application font does not reach the map', async ({ page }) => {
  await openEditor(page);
  const font = (selector: string) => page.locator(selector).first().evaluate((el) => getComputedStyle(el).fontFamily);
  expect(await font('body')).toContain('Familjen Grotesk');
  expect(await font('#canvas-container')).toContain('Barlow');
  expect(await font('#canvas-container svg')).not.toContain('Familjen');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('every tool is on the screen and can be reached', async ({ page }) => {
    await openEditor(page);
    const covered = await page.locator('.nav-island button:visible, .tool-dock-container .tool-btn:visible, .zoom-btn:visible')
      .evaluateAll((buttons) => buttons.filter((button) => {
        const box = button.getBoundingClientRect();
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return box.left < 0 || box.right > innerWidth || !button.contains(top);
      }).map((button) => button.id || button.className));
    expect(covered).toEqual([]);
  });
});

for (const [width, height] of [[360, 640], [844, 390], [1024, 600]] as const) {
  test(`the whole menu can be reached at ${width}x${height}, also with the station panel open`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openEditor(page);
    await page.evaluate(() => document.getElementById('stationEditor')!.classList.replace('stationEditorHidden', 'stationEditorShow'));
    await expect(page.locator('#stationEditor')).toHaveClass(/stationEditorShow/);
    await page.click('#hamburgerMenuBtn');
    const covered = await page.locator('#hamburgerMenuPopover :is(button, a)').evaluateAll((items) => items.filter((item) => {
      item.scrollIntoView({ block: 'nearest' });
      const box = item.getBoundingClientRect();
      return !item.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    }).map((item) => item.id || item.textContent));
    expect(covered).toEqual([]);
  });
}

test('tooltips explain the station types, and go away with the choices', async ({ page }) => {
  await openEditor(page);
  const tooltip = page.locator('.tooltip.show');
  await page.hover('#activeStationBtn');
  await expect(tooltip).toBeVisible();
  await page.click('#activeStationBtn');
  await expect(tooltip).toHaveCount(0);
  await page.hover('#startStationTool');
  await expect(tooltip).toBeVisible();
  await page.click('#startStationTool');
  await page.mouse.move(700, 400, { steps: 5 });
  await expect(tooltip).toHaveCount(0);
});

test('the text format popover lies on top of the dock', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openEditor(page);
  await page.click('#textEditTool');
  await page.mouse.click(440, 870);
  await expect(page.locator('#textFormatPopover')).toBeVisible();
  const covered = await page.locator('#textFormatPopover :is(button, select, input):visible').evaluateAll((items) => items.filter((item) => {
    const box = item.getBoundingClientRect();
    return !item.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  }).length);
  expect(covered).toBe(0);
});
