/**
 * @fileoverview Maps made with earlier versions still open unchanged.
 *
 * The files in `fixtures/maps` were exported by the engine versions of that month, so each pair of a JSON and an SVG
 * file describes the same map. Never regenerate them with the current engine. The snapshots pin where everything is
 * drawn: a difference there means existing maps shift for their owners.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import {
  FIXTURES, drawLineWithStation, expect, lineId as id, linkedMap as mapWith, listMaps, logIn, openEditor, readMap, saveAgain, settle, test, uploadMap, type MapData,
} from './helpers.js';

declare const document: any;
declare const window: any;

/** January 2025 used other key names (`metrolines`, `{X, Y}`), which JSON import refuses on purpose. */
const UNREADABLE_JSON = '2025-01';
const versions = fs.readdirSync(FIXTURES).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)).sort();
const jsonVersions = versions.filter((version) => version !== UNREADABLE_JSON);

const file = (version: string, type: 'json' | 'svg') => path.join(FIXTURES, `${version}.${type}`);
const readJson = (version: string): MapData => JSON.parse(fs.readFileSync(file(version, 'json'), 'utf8'));

/** The part of `actual` that the old file knew about: later versions may add keys, never change these. */
function knownPart(actual: any, old: any): any {
  if (Array.isArray(old)) return actual?.length === old.length ? old.map((item, i) => knownPart(actual[i], item)) : actual;
  if (old && typeof old === 'object' && actual && typeof actual === 'object') {
    return Object.fromEntries(Object.keys(old).map((key) => [key, knownPart(actual[key], old[key])]));
  }
  return actual;
}

/** The same map without an order: an SVG file is read back per layer, so lines and stations come in another order. */
function unordered(map: MapData): MapData {
  const sorted = (items: any[]) => [...items].sort((a, b) => JSON.stringify(a.position ?? a.start).localeCompare(JSON.stringify(b.position ?? b.start)));
  return {
    ...map,
    stations: sorted(map['stations']),
    metroLines: map['metroLines'].map((line: any) => ({ ...line, segments: sorted(line.segments) })),
  };
}

/** What is drawn and where, one element per line; notations that look the same are written the same. */
function drawing(page: Page): Promise<string> {
  return page.evaluate(() => {
    const canvas = new DOMParser().parseFromString(window.metromapApp.map.getCanvasContent(), 'image/svg+xml');
    const attributes = ['transform', 'points', 'x', 'y', 'dx', 'dy', 'width', 'height', 'stroke', 'stroke-width',
      'r', 'cx', 'cy', 'rx', 'ry', 'style', 'display', 'opacity',
      'fill', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor'];
    return [...canvas.querySelectorAll('svg, g[transform], polyline, rect, circle, text, tspan, image')].map((element: any) => {
      const values = attributes.filter((name) => element.hasAttribute(name))
        .map((name) => `${name}="${element.getAttribute(name).replace(/,\s*/g, ', ')}"`)
        .filter((value) => value !== 'font-style="normal"');
      const text = element.children.length === 0 ? element.textContent.trim() : '';
      return [element.tagName, ...values, text && JSON.stringify(text)].filter(Boolean).join(' ');
    }).join('\n') + '\n';
  });
}

/** Stores a map as it is, without the checks of a file import, and returns its id. */
function storeMap(page: Page, title: string, map: MapData): Promise<string> {
  return page.evaluate(async ([name, content]) => {
    const response = await fetch('/public/api/maps', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': window.__CSRF_TOKEN__ },
      body: JSON.stringify({ title: name, content }),
    });
    return (await response.json()).id;
  }, [title, JSON.stringify(map)]);
}

for (const version of jsonVersions) {
  test(`JSON file from ${version} imports unchanged`, async ({ page }) => {
    await openEditor(page);
    await uploadMap(page, file(version, 'json'));
    const old = readJson(version);
    expect(knownPart(await readMap(page), old)).toEqual(old);
    expect(await drawing(page)).toMatchSnapshot(`${version}-json.txt`);
  });
}

for (const version of versions) {
  test(`SVG file from ${version} imports unchanged`, async ({ page }) => {
    await openEditor(page);
    await uploadMap(page, file(version, 'svg'));
    // The JSON twin of the first format is unreadable, the next one holds the same map.
    const old = unordered(readJson(version === UNREADABLE_JSON ? '2025-02' : version));
    // That one version reported the inherited italic of the station name as the style of the date.
    if (version === '2026-03-station-format') old['stations'].forEach((station: any) => delete station.dateFormatting);
    expect(knownPart(unordered(await readMap(page)), old)).toEqual(old);
    expect(await drawing(page)).toMatchSnapshot(`${version}-svg.txt`);
  });
}

test.describe('the unsupported first JSON format', () => {
  test.use({ allowedErrors: [/Error loading map from JSON/] });
  test('JSON file from 2025-01 is refused and leaves the drawing alone', async ({ page }) => {
    await openEditor(page);
    await drawLineWithStation(page);
    const before = await readMap(page);
    await uploadMap(page, file(UNREADABLE_JSON, 'json'));
    expect(await readMap(page)).toEqual(before);
    await expect(page.locator('.toastify')).toBeVisible();
  });
});

test('a stored map of every version opens, saves and reopens unchanged', async ({ page }) => {
  test.setTimeout(90_000);
  await logIn(page, 'old-maps@example.com');
  for (const version of jsonVersions) {
    const old = readJson(version);
    const id = await storeMap(page, version, old);

    await openEditor(page, `/public/maps/${id}/edit`);
    const opened = await readMap(page);
    expect(knownPart(opened, old), version).toEqual(old);
    const drawn = await drawing(page);

    await saveAgain(page);
    await page.reload();
    await settle(page);
    expect(await readMap(page), version).toEqual(opened);
    expect(await drawing(page), version).toBe(drawn);
  }
  expect(await listMaps(page)).toHaveLength(jsonVersions.length);
});

test.describe('a connection station keeps its lines when a map is opened', () => {
  for (const { name, map, expected } of [
    { name: 'wide, at 315 degrees', map: mapWith([400, 380], [0, 1], 315, 3), expected: [0, 1] },
    { name: 'vertical', map: mapWith([400, 360], [0, 1], 90, 2), expected: [0, 1] },
    { name: 'wide, at 45 degrees', map: mapWith([400, 420], [0, 1], 45, 3), expected: [0, 1] },
    { name: 'not on the first line', map: mapWith([700, 400, 380], [1, 2], 315, 3), expected: [1, 2] },
    // Saved by a version that dropped the second line.
    { name: 'stored with its own line only', map: mapWith([400, 380], [0], 315, 3), expected: [0, 1] },
    { name: 'stored with a line it is not on', map: mapWith([700, 400, 420], [0], 45, 3), expected: [1, 2] },
    { name: 'on one line, far from the first', map: mapWith([700, 400], [1], 315, 3), expected: [1] },
  ]) {
    test(name, async ({ page }) => {
      await openEditor(page);
      await uploadMap(page, { name: 'map.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(map)) });
      const station = (await readMap(page))['stations'][0];
      // The first line decides which line takes the station along when it is moved.
      if (map['stations'][0].metroLines.length > 1) expect(station.metroLines).toEqual(expected.map(id));
      else expect([...station.metroLines].sort()).toEqual(expected.map(id).sort());
    });
  }

  test('with an empty line id among them', async ({ page }) => {
    await logIn(page, 'empty-line-id@example.com');
    const map = mapWith([400, 380], [0, 1], 315, 3);
    map['stations'][0].metroLines.push('', null);
    await openEditor(page, `/public/maps/${await storeMap(page, 'Empty id', map)}/edit`);
    expect((await readMap(page))['stations'][0]?.metroLines).toEqual([id(0), id(1)]);
  });
});

test('line ids without the "metroline" prefix still work in an SVG file', async ({ page }) => {
  const svg = fs.readFileSync(file('2025-02', 'svg'), 'utf8').replace(/metrolineid="[^"]*"/g, (ids) => ids.replaceAll('metrolinergb', 'rgb'));
  expect(svg).toContain('metrolineid="rgb');
  await openEditor(page);
  await uploadMap(page, { name: 'old.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
  const old = unordered(readJson('2025-02'));
  expect(knownPart(unordered(await readMap(page)), old)).toEqual(old);
});

test('exported JSON imports as the same map', async ({ page }) => {
  await openEditor(page);
  await uploadMap(page, file('2026-08-station-legend', 'json'));
  const before = await readMap(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(() => window.exportFunctions.metroMapDownloadJSON(window.metromapApp)),
  ]);
  const exported = fs.readFileSync(await download.path());
  await openEditor(page);
  await uploadMap(page, { name: 'export.json', mimeType: 'application/json', buffer: exported });
  expect(await readMap(page)).toEqual(before);
});
