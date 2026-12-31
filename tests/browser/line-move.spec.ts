/**
 * @fileoverview Dragging a line segment with the move tool really moves it, together with the stations on it.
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

async function drag(page: Page, from: [number, number], to: [number, number], tool = '#moveTool'): Promise<void> {
  await page.click(tool);
  await dragCanvas(page, from, to);
  await settle(page);
}

// A station is grabbed by its name and date too; slanted, those leave the line free
const station = (name: string, x: number, y: number, lines: number[], shape = 'normal') => ({
  name, type: 'w', shape, position: { x, y }, orientation: 315, width: 2, metroLines: lines.map(id),
});

/** Line 0 has two joined segments, line 1 crosses the first one and line 2 lies lower. */
function network(): MapData {
  const map = linkedMap([400, 700, 600], [0], 0, 2);
  map['metroLines'][0].segments = [
    { start: { x: 200, y: 400 }, end: { x: 600, y: 400 } }, { start: { x: 600, y: 400 }, end: { x: 900, y: 400 } },
  ];
  map['metroLines'][1].segments = [{ start: { x: 500, y: 200 }, end: { x: 500, y: 700 } }];
  map['stations'] = [
    station('On', 300, 400, [0]), station('End', 200, 400, [0], 'start'), station('Next', 800, 400, [0]),
    station('Crossing', 500, 300, [1]), station('Lower', 300, 600, [2]),
  ];
  return map;
}

const positions = async (page: Page): Promise<Record<string, number[]>> => Object.fromEntries(
  (await readMap(page))['stations'].map((s: any) => [s.name, [s.position.x, s.position.y]]));
const lineOf = async (page: Page, name: string): Promise<string[]> =>
  (await readMap(page))['stations'].find((s: any) => s.name === name).metroLines;
const segments = async (page: Page, line = 0): Promise<number[][]> =>
  (await readMap(page))['metroLines'].find((l: any) => l.metroLineId === id(line)).segments
    .map((s: any) => [s.start.x, s.start.y, s.end.x, s.end.y]).sort((a: number[], b: number[]) => a[0]! - b[0]!);
const undoSteps = (page: Page) => page.evaluate(() => window.metromapApp.stateManager.stateStack.length as number);

for (const zoom of [1, 1.5]) {
  test(`a dragged segment takes its own stations along and nothing else, at zoom ${zoom}`, async ({ page }) => {
    await open(page, network());
    await page.evaluate((value) => window.ui.setZoom(value), zoom);
    await drag(page, [400, 400], [423, 338]);
    expect(await segments(page)).toEqual([[220, 340, 620, 340], [600, 400, 900, 400]]);
    expect(await segments(page, 1)).toEqual([[500, 200, 500, 700]]);
    expect(await positions(page)).toEqual({
      On: [320, 340], End: [220, 340], Next: [800, 400], Crossing: [500, 300], Lower: [300, 600],
    });
    expect(await page.locator('#canvas-container polyline[transform]').count()).toBe(0);
  });
}

test('undo puts line and stations back in one step, and the move survives a save and reload', async ({ page }) => {
  await open(page, network());
  const before = await readMap(page);
  const steps = await undoSteps(page);
  await drag(page, [400, 400], [400, 300]);
  expect(await undoSteps(page)).toBe(steps + 1);
  const moved = await readMap(page);
  await page.click('#undoTool');
  await settle(page);
  expect(await positions(page)).toEqual(Object.fromEntries(
    before['stations'].map((s: any) => [s.name, [s.position.x, s.position.y]])));
  expect(await segments(page)).toEqual([[200, 400, 600, 400], [600, 400, 900, 400]]);
  await uploadMap(page, { name: 'm.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(moved)) });
  expect((await positions(page))['On']).toEqual([300, 300]);
  expect(await segments(page)).toEqual([[200, 300, 600, 300], [600, 400, 900, 400]]);
});

test('a click, a tiny drag and a drag back to the start change nothing', async ({ page }) => {
  await open(page, network());
  const before = await readMap(page);
  const steps = await undoSteps(page);
  await page.click('#moveTool');
  await clickCanvas(page, 400, 400);
  await dragCanvas(page, [400, 400], [405, 405]);
  await dragCanvas(page, [400, 400], [400, 300], [400, 400]);
  await settle(page);
  // The same for a station
  await dragCanvas(page, [300, 400], [300, 300], [300, 400]);
  await settle(page);
  expect(await readMap(page)).toEqual(before);
  expect(await undoSteps(page)).toBe(steps);
});

test('a station keeps its line when it is dropped on another line, and comes along again', async ({ page }) => {
  await open(page, network());
  // Line 2 ends up on line 0, which comes first in the map
  await drag(page, [400, 600], [400, 400]);
  expect(await lineOf(page, 'Lower')).toEqual([id(2)]);
  await page.evaluate(() => window.metromapApp.map.getCanvasContent(true));
  await uploadMap(page, {
    name: 'm.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(await readMap(page))),
  });
  expect(await lineOf(page, 'Lower')).toEqual([id(2)]);
  expect(await lineOf(page, 'On')).toEqual([id(0)]);
  await drag(page, [250, 400], [250, 600]);
  expect((await positions(page))['Lower']).toEqual([300, 600]);
  expect((await positions(page))['On']).toEqual([300, 400]);
});

test('a connection station moves with either line and is linked to what is under it then', async ({ page }) => {
  await open(page, linkedMap([400, 380, 600], [0, 1], 315, 3));
  await drag(page, [250, 380], [250, 280]);
  let [only] = (await readMap(page))['stations'];
  expect(only.position).toEqual({ x: 400, y: 300 });
  expect(only.metroLines).toEqual([id(1)]);
  await drag(page, [250, 280], [250, 380]);
  [only] = (await readMap(page))['stations'];
  expect(only.position).toEqual({ x: 400, y: 400 });
  expect([...only.metroLines].sort()).toEqual([id(0), id(1)].sort());
});

test('a line moved under a connection station is added to it', async ({ page }) => {
  await open(page, linkedMap([400, 600], [0], 315, 3));
  await drag(page, [250, 600], [250, 380]);
  const [only] = (await readMap(page))['stations'];
  expect(only.position).toEqual({ x: 400, y: 400 });
  expect(only.metroLines).toEqual([id(0), id(1)]);
});

test('a segment with a bend moves as a whole', async ({ page }) => {
  const map = network();
  map['metroLines'][2].segments = [
    { start: { x: 200, y: 600 }, end: { x: 500, y: 800 }, Segments: [{ x: 400, y: 600 }] },
  ];
  await open(page, map);
  await drag(page, [250, 600], [250, 560]);
  const line = (await readMap(page))['metroLines'].find((l: any) => l.metroLineId === id(2));
  expect(line.segments).toEqual([
    { start: { x: 200, y: 560 }, end: { x: 500, y: 760 }, Segments: [{ x: 400, y: 560 }] },
  ]);
  expect((await positions(page))['Lower']).toEqual([300, 560]);
});

test('the text tool does not drag a line', async ({ page }) => {
  await open(page, network());
  await drag(page, [400, 400], [400, 300], '#textEditTool');
  expect(await segments(page)).toEqual([[200, 400, 600, 400], [600, 400, 900, 400]]);
  expect(await page.locator('#canvas-container polyline[transform]').count()).toBe(0);
});

test('undo during a drag restores the map, and the next drag there and back leaves no undo step', async ({ page }) => {
  await open(page, network());
  const before = await readMap(page);
  await page.click('#moveTool');
  const at = (x: number, y: number) => page.evaluate(([mapX, mapY]) => {
    const box = window.document.querySelector('#canvas-container svg').getBoundingClientRect();
    return { x: box.left + mapX! * window.ui.getZoom(), y: box.top + mapY! * window.ui.getZoom() };
  }, [x, y]);
  const [start, half, end] = [await at(400, 400), await at(400, 330), await at(400, 300)];
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(half.x, half.y, { steps: 5 });
  await page.evaluate(() => window.metromapApp.undo());
  await page.mouse.move(end.x, end.y, { steps: 5 });
  await page.mouse.up();
  await settle(page);
  expect(await positions(page)).toEqual(Object.fromEntries(
    before['stations'].map((s: any) => [s.name, [s.position.x, s.position.y]])));
  const steps = await undoSteps(page);
  await dragCanvas(page, [400, 400], [400, 300], [400, 400]);
  await settle(page);
  expect(await undoSteps(page)).toBe(steps);
  await drag(page, [400, 400], [400, 300]);
  expect((await positions(page))['On']).toEqual([300, 300]);
  expect(await undoSteps(page)).toBe(steps + 1);
});

test('a station linked to a line beside it loses that line only when the nearest segment is dragged away', async ({ page }) => {
  const map = linkedMap([400, 380], [0, 1], 0, 3);
  map['metroLines'][1].segments.push({ start: { x: 600, y: 380 }, end: { x: 900, y: 380 } });
  await open(page, map);
  const only = async () => (await readMap(page))['stations'][0];
  await drag(page, [750, 380], [750, 600]);
  expect((await only()).metroLines).toEqual([id(0), id(1)]);
  await drag(page, [250, 380], [250, 700]);
  expect((await only()).metroLines).toEqual([id(0)]);
  expect((await only()).position).toEqual({ x: 400, y: 400 });
});

test('external ids survive an undo', async ({ page }) => {
  const map = network();
  map['externalUniqueId'] = 'MAP1';
  map['metroLines'][0].externalUniqueId = 'LINE1';
  map['stations'][0].externalUniqueId = 'STATION1';
  await open(page, map);
  await drag(page, [400, 400], [400, 300]);
  await page.click('#undoTool');
  await settle(page);
  const after = await readMap(page);
  expect([after['externalUniqueId'], after['metroLines'][0].externalUniqueId, after['stations'][0].externalUniqueId])
    .toEqual(['MAP1', 'LINE1', 'STATION1']);
});

test('an imported map keeps its own external id after an undo when the canvas underneath has one', async ({ page }) => {
  await openEditor(page);
  await page.evaluate(() => window.metromapApp.map.svgMap.setAttribute('externaluniqueid', 'CANVAS'));
  await page.evaluate((map) => window.metromapApp.map.fromJSON(map), { ...network(), externalUniqueId: 'OWN' });
  await settle(page);
  await drag(page, [400, 400], [400, 300]);
  await page.click('#undoTool');
  await settle(page);
  expect((await readMap(page))['externalUniqueId']).toBe('OWN');
});
