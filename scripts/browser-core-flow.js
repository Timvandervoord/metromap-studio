/**
 * @fileoverview Fixed editor regression for a browser check against `npm run serve:test`.
 *
 * Load it with the Playwright MCP tool `browser_run_code_unsafe` (`filename`: this file). It draws a line, adds and
 * renames a station, undoes the rename, exports JSON and imports it into a fresh map. Returns one PASS/FAIL per step.
 *
 * It leaves its helpers on `page.context().mm`, so later snippets can use them instead of rebuilding them:
 * `fresh()`, `click(x, y)` in canvas coordinates, `draw()`, `rename(name)`, `exportJson()` (returns a file path),
 * `upload(path)`, `state()`, `data()` and `errors` (console errors, page errors and HTTP >= 400 since the start).
 *
 * The server address is that of the open page, or http://localhost:3998 when no app page is open.
 */
async (page) => {
  const origin = /^http:\/\/localhost:\d+/.exec(page.url())?.[0] ?? 'http://localhost:3998';
  const context = page.context();
  const errors = context.mm?.errors ?? [];
  // Listeners belong to a tab, the helpers to the context: a new tab needs its own listeners.
  if (context.mm?.page !== page) {
    page.on('pageerror', (error) => errors.push(`pageerror ${error.message}`));
    page.on('console', (message) => {
      // Failed requests are reported with their URL by the response handler.
      if (message.type() === 'error' && !message.text().includes('the server responded with a status')) {
        errors.push(`console ${message.text().slice(0, 300)}`);
      }
    });
    page.on('response', (response) => {
      if (response.status() >= 400 && !response.url().endsWith('/favicon.ico')) {
        errors.push(`http ${response.status()} ${response.url()}`);
      }
    });
  }

  const mm = {
    page,
    errors,
    data: () => page.evaluate(() => window.MetroMapEngine.getData()),
    state: () => page.evaluate(() => ({
      tool: metromapApp.selectedTool,
      lines: metromapApp.map.lines.length,
      stations: metromapApp.map.stations.length,
      names: [...document.querySelectorAll('tspan.stationNameRule')].map((node) => node.textContent),
      undoSteps: metromapApp.stateManager.stateStack.length,
      zoom: ui.getZoom(),
    })),
    async fresh() {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${origin}/public/maps/new`);
      await page.waitForFunction(() => window.metromapApp?.map);
      // Bootstrap ignores a close while the modal is still fading in.
      await page.waitForSelector('#welcomeModal.show');
      await page.waitForTimeout(1000);
      await page.click('#welcome-new-map');
      await page.waitForSelector('#welcomeModal', { state: 'hidden' });
      await page.waitForTimeout(500);
    },
    async click(x, y) {
      const [left, top] = await page.evaluate(([mapX, mapY]) => {
        const box = document.querySelector('#canvas-container svg').getBoundingClientRect();
        return [box.left + mapX * ui.getZoom(), box.top + mapY * ui.getZoom()];
      }, [x, y]);
      await page.mouse.move(left, top, { steps: 5 });
      await page.mouse.click(left, top);
      await page.waitForTimeout(300);
    },
    /** Horizontal line from (200, 400) to (600, 400) with one station at (400, 400). */
    async draw() {
      await page.click('#activeColorBtn');
      await page.locator('#metroline-buttons .metro-button').first().click();
      await mm.click(200, 400);
      await mm.click(600, 400);
      await page.click('#activeStationBtn');
      await page.click('#normalStationTool');
      await mm.click(400, 400);
    },
    /** Renames the station at (400, 400) through the station panel. */
    async rename(name) {
      await page.click('#moveTool');
      await mm.click(400, 400);
      await page.fill('#stationEditorName', name, { timeout: 5000 });
      await page.press('#stationEditorName', 'Tab');
      await page.waitForTimeout(400);
    },
    async exportJson() {
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 10000 }),
        page.evaluate(() => exportFunctions.metroMapDownloadJSON(window.metromapApp)),
      ]);
      const path = `${await download.path()}.json`;
      await download.saveAs(path);
      return path;
    },
    async upload(path) {
      await page.locator('#uploadMap').setInputFiles(path);
      await page.waitForTimeout(1500);
    },
  };
  context.mm = mm;

  const steps = [];
  const check = (name, ok, detail) => steps.push(ok ? `PASS ${name}` : `FAIL ${name}: ${JSON.stringify(detail)}`);
  const firstError = errors.length;
  try {
    await mm.fresh();
    await mm.draw();
    let state = await mm.state();
    const drawn = await mm.data();
    const segments = drawn.metroLines[0]?.segments.map(({ start, end }) => [start.x, start.y, end.x, end.y].join());
    const position = drawn.stations[0]?.position;
    check('draw line and station', state.lines === 1 && state.stations === 1
      && segments?.join('|') === '200,400,600,400' && position?.x === 400 && position?.y === 400,
    { state, segments, position });
    const originalName = state.names[0];

    await mm.rename('Core flow');
    state = await mm.state();
    check('rename station', state.names[0] === 'Core flow', state);

    await page.click('#undoTool');
    await page.waitForTimeout(600);
    state = await mm.state();
    const undone = await mm.data();
    check('undo rename', state.stations === 1 && state.names[0] === originalName
      && JSON.stringify(undone.metroLines) === JSON.stringify(drawn.metroLines), { state, lines: undone.metroLines });

    await mm.rename('Core flow');
    const before = await mm.data();
    const file = await mm.exportJson();
    await mm.fresh();
    await mm.upload(file);
    const after = await mm.data();
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
    // The data can be right while the drawing is not, so the drawn name counts too.
    state = await mm.state();
    check('export and import JSON', changed.length === 0 && state.lines === 1 && state.stations === 1
      && state.names[0] === 'Core flow', { changed, state });
  } catch (error) {
    steps.push(`FAIL stopped: ${error.message.slice(0, 400)}`);
  }
  check('no errors in the console', errors.length === firstError, errors.slice(firstError));
  return steps;
}
