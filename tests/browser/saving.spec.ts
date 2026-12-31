/** @fileoverview Nobody loses work: logging in, saving, undo and import keep the map and its stored copy right. */
import path from 'node:path';
import {
  FIXTURES, clickCanvas, drawLineWithStation, expect, listMaps, logIn, logInWithCode, openEditor, readMap,
  renameStation, saveAgain, saveNewMap, settle, test, uploadMap,
} from './helpers.js';

test('an anonymous drawing survives login, saving, editing and reloading', async ({ page }) => {
  await openEditor(page);
  await drawLineWithStation(page);
  await renameStation(page, 'Before login');
  const drawn = await readMap(page);

  await page.click('#btn-save');
  await logInWithCode(page, 'first-save@example.com');
  expect(await readMap(page)).toEqual(drawn);

  const id = await saveNewMap(page, 'First map');
  await renameStation(page, 'After login');
  await saveAgain(page);
  const saved = await readMap(page);

  await page.reload();
  await settle(page);
  expect(await readMap(page)).toEqual(saved);
  expect(saved.stations[0].name).toBe('After login');
  expect(await listMaps(page)).toMatchObject([{ id, title: 'First map' }]);
});

test('undo on a stored map and saving updates that map, without a duplicate', async ({ page }) => {
  await logIn(page, 'undo-save@example.com');
  await drawLineWithStation(page);
  const id = await saveNewMap(page, 'Undo');
  await page.reload();
  await settle(page);

  await renameStation(page, 'Mistake');
  await page.click('#undoTool');
  await expect.poll(async () => (await readMap(page)).stations[0].name).not.toBe('Mistake');
  await renameStation(page, 'Right');
  await saveAgain(page);

  expect(page.url()).toContain(id);
  expect(await listMaps(page)).toHaveLength(1);
  await page.reload();
  await settle(page);
  expect((await readMap(page)).stations[0].name).toBe('Right');
});

test('importing a file into a stored map saves a new map and leaves the original alone', async ({ page }) => {
  await logIn(page, 'import-save@example.com');
  await drawLineWithStation(page);
  const id = await saveNewMap(page, 'Original');
  const original = await readMap(page);

  await uploadMap(page, path.join(FIXTURES, '2026-08-station-legend.json'));
  await expect(page).toHaveURL(/\/public\/maps\/new$/);
  const newId = await saveNewMap(page, 'Imported');

  expect(newId).not.toBe(id);
  expect(await listMaps(page)).toHaveLength(2);
  await openEditor(page, `/public/maps/${id}/edit`);
  expect(await readMap(page)).toEqual(original);
});

const undoSteps = (page: Page) => page.evaluate(() => window.metromapApp.stateManager.stateStack.length as number);

test('undo goes back one step at a time, to the empty map', async ({ page }) => {
  await openEditor(page);
  await drawLineWithStation(page);
  const drawn = await readMap(page);
  await renameStation(page, 'One');
  const renamed = await readMap(page);
  await renameStation(page, 'Two');

  await page.click('#undoTool');
  await settle(page);
  expect(await readMap(page)).toEqual(renamed);
  await page.click('#undoTool');
  await settle(page);
  expect(await readMap(page)).toEqual(drawn);
  await page.click('#undoTool');
  await settle(page);
  const line = await readMap(page);
  expect(line.stations).toEqual([]);
  expect(line.metroLines).toHaveLength(1);
  await page.click('#undoTool');
  await settle(page);
  expect((await readMap(page)).metroLines).toEqual([]);
  expect(await undoSteps(page)).toBe(0);
});

test('undo right after the first station and a click on it removes the station', async ({ page }) => {
  await openEditor(page);
  await drawLineWithStation(page);
  await page.click('#moveTool');
  await clickCanvas(page, 400, 400);
  await page.click('#undoTool');
  await settle(page);
  expect((await readMap(page)).stations).toEqual([]);
});

test('opening a new map leaves nothing to undo, and neither does a click on a line', async ({ page }) => {
  await openEditor(page);
  expect(await undoSteps(page)).toBe(0);
  await drawLineWithStation(page);
  const steps = await undoSteps(page);
  await page.click('#moveTool');
  await clickCanvas(page, 500, 400);
  expect(await undoSteps(page)).toBe(steps);
});

test('a shared map shows the saved drawing, view-only', async ({ page, browser }) => {
  await logIn(page, 'share@example.com');
  await uploadMap(page, path.join(FIXTURES, '2026-08-station-legend.json'));
  await saveNewMap(page, 'Shared');
  const saved = await readMap(page);
  await page.click('#btn-share');
  await expect(page.locator('#share-url-input')).toHaveValue(/\/shared\/[0-9a-f]{32}$/);
  const address = new URL(await page.locator('#share-url-input').inputValue()).pathname;

  const visitor = await (await browser.newContext()).newPage();
  const errors: string[] = [];
  visitor.on('pageerror', (error) => errors.push(error.message));
  await visitor.goto(new URL(address, page.url()).href);
  await settle(visitor);
  expect(await readMap(visitor)).toEqual(saved);
  await expect(visitor.locator('#btn-save')).toHaveCount(0);
  expect(errors).toEqual([]);
  await visitor.context().close();
});

test('a map title with HTML in it is shown as text', async ({ page }) => {
  const title = `<img src=x onerror="document.title='hacked'"> & <b>'bold'</b>`;
  await logIn(page, 'html-title@example.com');
  await drawLineWithStation(page);
  await saveNewMap(page, title);
  await page.click('#btn-my-maps');
  await expect(page.locator('.dashboard-map-card .fw-semibold')).toHaveText(title);
  await expect(page.locator('.dashboard-map-card img.dashboard-thumbnail')).toHaveAttribute('src', /^data:image\/png/);
  expect(await page.title()).not.toBe('hacked');
});

test.describe('a file that is not a map', () => {
  test.use({ allowedErrors: [/Error loading map from JSON/] });

  for (const { name, content } of [
    { name: 'broken JSON', content: '{"title":' },
    { name: 'a map with an invalid line', content: '{"title":"x","dimensions":{"width":1440,"height":960},"metroLines":[{}]}' },
    { name: 'JSON without a map', content: '{"title":"x"}' },
    { name: 'JSON with a size but no lines', content: '{"title":"x","dimensions":{"width":1440,"height":960}}' },
  ]) {
    test(`${name} leaves the drawing alone and says so`, async ({ page }) => {
      await openEditor(page);
      await drawLineWithStation(page);
      const before = await readMap(page);
      await uploadMap(page, { name: 'map.json', mimeType: 'application/json', buffer: Buffer.from(content) });
      expect(await readMap(page)).toEqual(before);
      await expect(page.locator('.toastify')).toBeVisible();
    });
  }
});

test('an exported empty map imports again', async ({ page }) => {
  await openEditor(page);
  const empty = await readMap(page);
  await drawLineWithStation(page);
  await uploadMap(page, { name: 'map.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(empty)) });
  expect(await readMap(page)).toEqual(empty);
});
