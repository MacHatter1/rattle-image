'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const sharp = require('sharp');
const { chromium, firefox, webkit } = require('playwright');
const engine = process.env.IMAGE_BROWSER || 'chromium';
const browserType = { chromium, firefox, webkit }[engine];
if (!browserType) throw new Error('Use IMAGE_BROWSER=chromium, firefox or webkit');
const { AxeBuilder } = require('@axe-core/playwright');

const url = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const button = (page, name) => page.getByRole('button', { name, exact: true });
const tab = (page, name) => page.getByRole('tab', { name, exact: true });
let browser;

before(async () => {
  browser = await browserType.launch({ executablePath: engine === 'chromium' ? process.env.CHROMIUM_PATH : undefined });
});
after(async () => { await browser?.close(); });

async function open(t, mobile = false) {
  const context = await browser.newContext({
    isMobile: mobile && engine !== 'firefox', hasTouch: mobile, offline: true,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1350, height: 850 },
  });
  const page = await context.newPage();
  const errors = [];
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', req => {
    if (/^https?:/.test(req.url())) errors.push('Unexpected network request: ' + req.url());
  });
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  await page.goto(url);
  await page.getByText('summit.jpg', { exact: true }).waitFor({ state: 'attached' });
  return page;
}

async function download(page) {
  const promise = page.waitForEvent('download');
  await button(page, 'Export PNG').click();
  const file = await promise;
  const png = sharp(await file.path());
  const { data, info } = await png.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { file: file.suggestedFilename(), data, info };
}

test('offline studio, divider, presets, history and source explorer', async t => {
  const page = await open(t);
  const divider = page.getByRole('slider', { name: 'Before and after divider' });
  const box = await divider.boundingBox();
  const moveTo = x => page.mouse.move(box.x + box.width * x, box.y + box.height / 2);
  await moveTo(0.48);
  await page.mouse.down();
  await moveTo(0.25);
  await page.mouse.up();
  assert.equal(await divider.inputValue(), '25');
  await divider.press('ArrowRight');
  assert.equal(await divider.inputValue(), '26');

  await button(page, 'Cobalt palette').click();
  await button(page, 'Swap colors').click();
  assert.equal(await page.getByLabel('Shadow color').inputValue(), '#b7f5f9');
  await button(page, 'Undo').click();
  assert.equal(await page.getByLabel('Shadow color').inputValue(), '#151d80');
  await button(page, 'Redo').click();
  assert.equal(await page.getByLabel('Highlight color').inputValue(), '#151d80');

  await button(page, 'Solarize').click();
  await page.getByLabel('Cutoff', { exact: true }).fill('42');
  await tab(page, 'Rattle').click();
  await page.getByText(/--effect solarize --cutoff 42/).waitFor();
  assert.match(await page.locator('#command').textContent(), /--sample summit /);
  const selector = page.getByRole('combobox', { name: 'Function' });
  assert.equal(await selector.inputValue(), 'solarize');
  assert.equal(await selector.getByRole('option').count(), 11);
  await selector.selectOption('project');
  await page.getByText(/pub fn project/).waitFor();
  await tab(page, 'Rattle').press('Home');
  assert.equal(await tab(page, 'Effects').getAttribute('aria-selected'), 'true');
  await button(page, 'Keyboard shortcuts').click();
  await page.getByRole('dialog').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
});

test('upload, invert, crop, resize and inspect exported PNG pixels', async t => {
  const page = await open(t);
  const source = Buffer.from([
    255, 0, 0, 255,    0, 255, 0, 255,    0, 0, 255, 255,
    255, 255, 0, 255,  255, 0, 255, 128,  0, 255, 255, 255,
  ]);
  const buffer = await sharp(source, { raw: { width: 3, height: 2, channels: 4 } }).png().toBuffer();
  const chooser = page.waitForEvent('filechooser');
  await button(page, 'Open image').click();
  await (await chooser).setFiles({ name: 'pixels.png', mimeType: 'image/png', buffer });
  await page.getByText('pixels.png', { exact: true }).waitFor();
  await button(page, 'Negative').click();
  await tab(page, 'Crop & size').click();
  await button(page, '1:1').click();
  assert.equal(await page.getByLabel('Crop width').inputValue(), '2');
  const width = page.getByRole('spinbutton', { name: 'Width', exact: true });
  await width.fill('6000');
  await width.press('Tab');
  await page.getByRole('alert').waitFor();
  assert.equal(await button(page, 'Apply crop & size').isDisabled(), true);
  await width.fill('4');
  await width.press('Tab');
  assert.equal(await page.getByRole('spinbutton', { name: 'Height', exact: true }).inputValue(), '4');
  await button(page, 'Apply crop & size').click();
  const { file, data, info } = await download(page);
  assert.equal(file, 'pixels-invert.png');
  assert.equal(info.width, 4);
  assert.equal(info.height, 4);
  const expected = Buffer.from([
    0, 255, 255, 255, 255, 0, 255, 255,
    0, 0, 255, 255, 0, 255, 0, 128,
  ]);
  for (let i = 0; i < 16; i++) {
    const offset = 4 * (Math.floor(i / 8) * 2 + Math.floor((i % 4) / 2));
    assert.deepEqual(data.subarray(4 * i, 4 * i + 4), expected.subarray(offset, offset + 4));
  }
});

test('drag a crop handle, apply the selection and undo or redo it', async t => {
  const page = await open(t);
  await tab(page, 'Crop & size').click();
  const box = await page.locator('#frame').boundingBox();
  await page.mouse.move(box.x + box.width - 4, box.y + box.height - 4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  const width = Number(await page.getByLabel('Crop width').inputValue());
  const height = Number(await page.getByLabel('Crop height').inputValue());
  assert(Math.abs(width - 640) < 4 && Math.abs(height - 457) < 4);
  await button(page, 'Apply crop & size').click();
  await button(page, 'Undo').click();
  await tab(page, 'Rattle').click();
  assert.doesNotMatch(await page.locator('#command').textContent(), /--crop/);
  await button(page, 'Redo').click();
  assert((await page.locator('#command').textContent()).includes('--crop 0,0,' + width + ',' + height));
});

test('reject unsupported files without discarding the active image', async t => {
  const page = await open(t);
  await page.locator('input[type=file]').setInputFiles({
    name: 'test.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image'),
  });
  await page.getByText('Choose a PNG, JPEG or WebP image.').waitFor();
  await page.getByText('summit.jpg', { exact: true }).waitFor();
  await button(page, 'Open sample Neon').click();
  await page.getByText('neon.jpg', { exact: true }).waitFor();
  await button(page, 'Open sample Macaw').click();
  await page.getByText('macaw.jpg', { exact: true }).waitFor();
  await button(page, 'Open sample Twilight').click();
  await page.getByText('twilight.jpg', { exact: true }).waitFor();
});

test('touch layout and each panel fit 320–1280px viewports', async t => {
  const page = await open(t, true);
  await button(page, 'Threshold').tap();
  await page.getByRole('slider', { name: 'Cutoff' }).waitFor();
  for (const width of [320, 360, 375, 390, 414, 511, 712, 820, 902, 1024, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    for (const name of ['Effects', 'Rattle', 'Crop & size']) {
      await tab(page, name).tap();
      const [span, actual] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      assert.equal(actual, width, name + ' at ' + width);
      assert.equal(span, width, name + ' at ' + width);
    }
  }
});

test('automated accessibility scan of all three panels', async t => {
  const page = await open(t);
  for (const name of ['Effects', 'Crop & size', 'Rattle']) {
    await tab(page, name).click();
    // CSS is already loaded. Avoid a second cross-origin fetch on file://.
    const result = await new AxeBuilder({ page }).options({ preload: false }).analyze();
    const issues = result.violations.map(v => ({
      rule: v.id, nodes: v.nodes.map(n => [n.target, n.failureSummary]),
    }));
    assert.deepEqual(issues, [], name + ': ' + JSON.stringify(issues));
  }
});

test('trace samples the output pixel and displays the exact AnTT definition', async t => {
  const page = await open(t);
  await tab(page, 'Rattle').click();
  assert.equal(await page.getByRole('combobox', { name: 'Function' }).inputValue(), 'duotone');
  await button(page, 'Pick pixel').click();
  const box = await page.locator('#frame').boundingBox();
  await page.mouse.click(box.x + 0.72 * box.width, box.y + 0.23 * box.height);
  const x = Number(await page.getByLabel('Pixel X').inputValue());
  const y = Number(await page.getByLabel('Pixel Y').inputValue());
  assert(Math.abs(x - 921) < 3 && Math.abs(y - 210) < 3);
  const expected = await page.locator('#after').evaluate((canvas, { x, y }) =>
    [...canvas.getContext('2d').getImageData(x, y, 1, 1).data].join(', '), { x, y });
  assert.equal(await page.locator('#pixelOut').textContent(), expected);
  await page.getByText('Duotone specification in AnTT').click();
  await page.getByText(/abbrev pub duotone/).waitFor();
});
