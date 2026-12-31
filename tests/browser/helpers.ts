/**
 * @fileoverview Shared steps for the browser tests: a page that fails on console errors, login, drawing and reading
 * the map. Import `test` and `expect` from here.
 */
import { test as base, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any -- the engine publishes untyped globals */
declare const window: any;
declare const document: any;
declare const sessionStorage: any;

export type MapData = Record<string, any>;

export const FIXTURES = path.resolve(import.meta.dirname, 'fixtures/maps');

/** `page` without the welcome screen; the test fails on an uncaught error, a blocked resource or a server error. */
export const test = base.extend<{ allowedErrors: RegExp[] }>({
  allowedErrors: [[], { option: true }],
  page: async ({ page, allowedErrors }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      // Failed requests are reported with their URL below.
      if (message.type() === 'error' && !message.text().includes('the server responded with a status')) {
        errors.push(`console: ${message.text()}`);
      }
    });
    page.on('response', (response) => {
      if (response.status() >= 400 && !response.url().endsWith('/favicon.ico')) {
        errors.push(`http ${response.status()}: ${response.url()}`);
      }
    });
    await page.addInitScript(() => sessionStorage.setItem('mm-skip-welcome', '1'));
    await use(page);
    expect(errors.filter((error) => !allowedErrors.some((allowed) => allowed.test(error)))).toEqual([]);
  },
});
export { expect };

/** Opens an editor page and waits until the map is drawn and the stations are linked to their lines. */
export async function openEditor(page: Page, url = '/public/maps/new'): Promise<void> {
  await page.goto(url);
  await settle(page);
}

/** Waits for fonts and for the engine's station update, which runs a few frames after an import. */
export async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() => window.metromapApp?.map && window.MetroMapEngine?.isReady());
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
}

/** The map as the application would save it. */
export function readMap(page: Page): Promise<MapData> {
  return page.evaluate(() => JSON.parse(JSON.stringify(window.MetroMapEngine.getData())));
}

/** Clicks a point given in canvas coordinates, whatever the zoom or scroll position. */
export async function clickCanvas(page: Page, x: number, y: number): Promise<void> {
  const point = await page.evaluate(([mapX, mapY]) => {
    const box = document.querySelector('#canvas-container svg').getBoundingClientRect();
    return { x: box.left + mapX! * window.ui.getZoom(), y: box.top + mapY! * window.ui.getZoom() };
  }, [x, y]);
  await page.mouse.move(point.x, point.y, { steps: 5 });
  await page.mouse.click(point.x, point.y);
}

/** Drags with the active tool along points given in canvas coordinates. */
export async function dragCanvas(page: Page, ...path: [number, number][]): Promise<void> {
  const [start, ...rest] = await page.evaluate((points) => {
    const box = document.querySelector('#canvas-container svg').getBoundingClientRect();
    const zoom = window.ui.getZoom();
    return points.map(([x, y]) => ({ x: box.left + x! * zoom, y: box.top + y! * zoom }));
  }, path);
  await page.mouse.move(start!.x, start!.y);
  await page.mouse.down();
  for (const point of rest) {
    await page.mouse.move(point.x, point.y, { steps: 10 });
    await page.waitForTimeout(50); // The engine handles at most one movement per 16 ms.
  }
  await page.mouse.up();
}

/** Draws a horizontal line from (200, 400) to (600, 400) with one station at (400, 400). */
export async function drawLineWithStation(page: Page): Promise<void> {
  await page.click('#activeColorBtn');
  await page.locator('#metroline-buttons .metro-button').first().click();
  await clickCanvas(page, 200, 400);
  await clickCanvas(page, 600, 400);
  await page.click('#activeStationBtn');
  await page.click('#normalStationTool');
  await clickCanvas(page, 400, 400);
  await expect.poll(async () => (await readMap(page)).stations.length).toBe(1);
  await page.waitForTimeout(700); // The engine selects a new station half a second later.
}

/** Renames the station at (400, 400) through the station panel. */
export async function renameStation(page: Page, name: string): Promise<void> {
  await page.click('#moveTool');
  await clickCanvas(page, 400, 400);
  await page.fill('#stationEditorName', name);
  await page.press('#stationEditorName', 'Tab');
  await expect.poll(async () => (await readMap(page)).stations[0].name).toBe(name);
}

/** Uploads a map file through the upload field of the menu and the welcome screen. */
export async function uploadMap(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) {
  await page.locator('#uploadMap').setInputFiles(file);
  await settle(page);
}

/** Logs in through the login window that is open now, with the code from the server output. */
export async function logInWithCode(page: Page, email: string): Promise<void> {
  await page.fill('#login-email', email);
  await page.click('#login-submit-email');
  await expect(page.locator('#login-code')).toBeVisible();
  await page.fill('#login-code', await loginCode(email));
  await page.click('#login-submit-code');
  await expect(page.locator('#loginModal')).toBeHidden();
}

async function loginCode(email: string): Promise<string> {
  let code: string | undefined;
  await expect.poll(() => {
    const mail = fs.readFileSync(process.env['BROWSER_TEST_SERVER_LOG']!, 'utf8').split(`[DEV] Mail to ${email} `)[1];
    code = mail?.match(/\b\d{6}\b/)?.[0];
    return code;
  }).toBeTruthy();
  return code!;
}

/** Logs in on a new map without touching the canvas. */
export async function logIn(page: Page, email: string): Promise<void> {
  await openEditor(page);
  await page.click('#btn-save');
  await logInWithCode(page, email);
}

/** Saves a map that has no address yet and returns its id. */
export async function saveNewMap(page: Page, title: string): Promise<string> {
  await page.click('#btn-save');
  await expect(page.locator('#save-map-title')).toBeFocused();
  await page.fill('#save-map-title', title);
  await page.click('#save-map-confirm');
  await page.waitForURL(/\/public\/maps\/[0-9a-f-]{36}\/edit$/);
  await expect(page.locator('#saveMapModal')).toBeHidden();
  return page.url().split('/').at(-2)!;
}

/** Saves the open, already stored map and waits for the server. */
export async function saveAgain(page: Page): Promise<void> {
  const saved = page.waitForResponse((response) => response.request().method() !== 'GET'
    && response.url().includes('/api/maps'));
  await page.click('#btn-save');
  expect((await saved).ok()).toBe(true);
}

/** The maps of the logged-in user, as the server lists them. */
export function listMaps(page: Page): Promise<{ id: string; title: string }[]> {
  return page.evaluate(async () => (await fetch('/public/api/maps')).json());
}

const COLORS = [[240, 137, 0], [0, 121, 125], [120, 40, 160]];

/** The id of a line of `linkedMap`. */
export const lineId = (index: number) => `metrolinergb${COLORS[index]!.join('')}`;

/** A map with horizontal lines at the given heights and one connection station at (400, 400). */
export function linkedMap(heights: number[], linked: number[], orientation: number, width: number): MapData {
  return {
    title: 'Links',
    dimensions: { width: 1440, height: 960 },
    metroLines: heights.map((y, index) => ({
      metroLineId: lineId(index),
      color: { r: COLORS[index]![0], g: COLORS[index]![1], b: COLORS[index]![2] },
      segments: [{ start: { x: 200, y }, end: { x: 600, y } }],
    })),
    stations: [{
      name: 'Overleg', type: 'w', shape: 'connection', position: { x: 400, y: 400 }, orientation, width,
      metroLines: linked.map(lineId),
    }],
  };
}
