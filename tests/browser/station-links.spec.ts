/**
 * @fileoverview Connection stations stay linked to the right lines while the map is edited: an action changes only the
 * links it is about.
 */
import type { Page } from '@playwright/test';
import {
  clickCanvas, dragCanvas, expect, lineId as id, linkedMap, openEditor, readMap, settle, test, uploadMap, type MapData,
} from './helpers.js';

declare const window: any;

async function open(page: Page, map: MapData): Promise<void> {
  await openEditor(page);
  await uploadMap(page, { name: 'map.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(map)) });
}

async function drawLine(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const before = await segmentCount(page);
  await page.click('#activeColorBtn');
  await page.locator('#metroline-buttons .metro-button').nth(5).click();
  await clickCanvas(page, ...from);
  await clickCanvas(page, ...to);
  await settle(page);
  expect(await segmentCount(page)).toBe(before + 1);
}

async function drag(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  await page.click('#moveTool');
  await dragCanvas(page, from, to);
  await settle(page);
}

const segmentCount = async (page: Page) =>
  (await readMap(page))['metroLines'].reduce((sum: number, line: any) => sum + line.segments.length, 0);
const links = async (page: Page): Promise<string[]> => (await readMap(page))['stations'][0].metroLines;

/** Two parallel lines under a station, per way it can lie. */
const STATIONS = [
  { name: 'wide, 315 degrees', heights: [400, 380], orientation: 315, width: 3 },
  { name: 'wide, 135 degrees', heights: [400, 380], orientation: 135, width: 3 },
  { name: 'wide, 45 degrees', heights: [400, 420], orientation: 45, width: 3 },
  { name: 'wide, 225 degrees', heights: [400, 440], orientation: 225, width: 4 },
  { name: 'vertical', heights: [400, 360], orientation: 90, width: 2 },
];

for (const { name, heights, orientation, width } of STATIONS) {
  test(`${name}: keeps both lines after drawing elsewhere and exporting`, async ({ page }) => {
    await open(page, linkedMap(heights, [0, 1], orientation, width));
    await drawLine(page, [200, 700], [600, 700]);
    expect(await links(page)).toEqual([id(0), id(1)]);
    await page.evaluate(() => window.metromapApp.map.getCanvasContent(true));
    expect(await links(page)).toEqual([id(0), id(1)]);
  });

  for (const zoom of [0.5, 1, 1.5]) {
    test(`${name}: detection finds both lines at zoom ${zoom}`, async ({ page }) => {
      await open(page, linkedMap(heights, [0, 1], orientation, width));
      await page.evaluate((value) => window.ui.setZoom(value), zoom);
      await page.evaluate(() => {
        const { map } = window.metromapApp;
        map.updateStationMetrolineIds(map.stations[0]);
      });
      expect(await links(page)).toEqual([id(0), id(1)]);
    });
  }
}

test('a click on the station changes nothing, dragging it away unlinks', async ({ page }) => {
  // The third line is not under the station, but was stored: a click is no reason to drop it.
  await open(page, linkedMap([400, 380, 700], [0, 1, 2], 315, 3));
  await page.click('#moveTool');
  await clickCanvas(page, 400, 400);
  await settle(page);
  expect(await links(page)).toEqual([id(0), id(1), id(2)]);
  await drag(page, [400, 400], [400, 700]);
  expect(await links(page)).toEqual([id(2)]);
});

test('a line drawn under the station is added, also to a slanted one', async ({ page }) => {
  await open(page, linkedMap([400, 380], [0, 1], 315, 4));
  await drawLine(page, [200, 360], [600, 360]);
  const found = await links(page);
  expect(found.slice(0, 2)).toEqual([id(0), id(1)]);
  expect(found).toHaveLength(3);
  await page.click('#undoTool');
  await settle(page);
  expect(await links(page)).toEqual([id(0), id(1)]);
});

test('erasing a segment unlinks only when the line no longer reaches the station', async ({ page }) => {
  const map = linkedMap([400, 380], [0, 1], 315, 3);
  map['metroLines'][1].segments.push({ start: { x: 600, y: 380 }, end: { x: 800, y: 380 } });
  await open(page, map);
  await page.click('#eraserTool');
  await clickCanvas(page, 700, 380);
  await settle(page);
  expect(await segmentCount(page)).toBe(2);
  expect(await links(page)).toEqual([id(0), id(1)]);
  await page.click('#undoTool');
  await settle(page);
  await page.click('#eraserTool');
  await clickCanvas(page, 250, 380);
  await settle(page);
  expect(await segmentCount(page)).toBe(2);
  expect(await links(page)).toEqual([id(0)]);
});

test('erasing a whole line unlinks it, also when it carries the station', async ({ page }) => {
  await open(page, linkedMap([400, 380], [0, 1], 315, 3));
  await page.click('#eraserTool');
  await clickCanvas(page, 250, 400);
  await settle(page);
  expect(await links(page)).toEqual([id(1)]);
});

test('a station placed on two lines gets both, without an extra undo step on the first click', async ({ page }) => {
  const map = linkedMap([400, 380, 360], [0], 315, 2);
  map['stations'] = [];
  await open(page, map);
  await page.click('#activeStationBtn');
  await page.click('#connectionStationTool');
  await clickCanvas(page, 400, 400);
  await settle(page);
  expect((await links(page)).sort()).toEqual([id(0), id(1)].sort());
  expect(await page.evaluate(() => window.metromapApp.map.getCanvasContent())).not.toContain('stroke-opacity');
  const steps = () => page.evaluate(() => window.metromapApp.stateManager.stateStack.length as number);
  const before = await steps();
  await page.click('#moveTool');
  await clickCanvas(page, 400, 400);
  await settle(page);
  expect(await steps()).toBe(before);
});

test('turning and widening a station links exactly the lines under it', async ({ page }) => {
  await open(page, linkedMap([400, 380, 360], [0], 0, 2));
  await page.click('#moveTool');
  await clickCanvas(page, 400, 400);
  const change = (property: string, value: number) => page.evaluate(
    ([name, data]) => window.metromapApp.changeSelectedStationProperty(name, data), [property, value] as const);
  for (const [property, value, expected] of [
    ['rotation', 315, [0, 1]], ['width', 4, [0, 1, 2]], ['width', 2, [0, 1]], ['rotation', 45, [0]],
  ] as const) {
    await change(property, value);
    await settle(page);
    expect([...await links(page)].sort(), `${property} ${value}`).toEqual(expected.map(id).sort());
  }
});

test('a narrow slanted station just beside its line keeps it after an import and a crossing line', async ({ page }) => {
  const map = linkedMap([700, 405], [1], 45, 1);
  map['metroLines'][1].segments[0].start.x = 400;
  await open(page, map);
  expect(await links(page)).toEqual([id(1)]);
  await drawLine(page, [400, 300], [400, 500]);
  const found = await links(page);
  expect(found[0]).toBe(id(1));
  expect(found).toHaveLength(2);
});
