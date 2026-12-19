const { test, expect } = require('@playwright/test');
const { BASE_URL, monitor } = require('./helpers.cjs');

for (const width of [390, 1280]) {
  test(`?make-lesson opens drawer, copies starter prompt, and clears status on close at ${width}px`, async ({ page }) => { // Tests UI INV-25
    await page.setViewportSize({ width, height: 844 });
    const errors = monitor(page);
    const external = [];
    const threeOrMainRequests = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.origin !== new URL(BASE_URL).origin) external.push(request.url());
      if (/\/(?:three|main)(?:-[^.]+)?\.js$/i.test(url.pathname)) threeOrMainRequests.push(url.pathname);
    });

    await page.addInitScript(() => {
      window.__copiedText = null;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text) => { window.__copiedText = text; },
        },
      });
    });

    await page.goto(new URL('?no-webgl=1&make-lesson', BASE_URL).href);
    const drawer = page.locator('#lesson-drawer');
    const copyButton = page.locator('#lesson-author-copy');
    const downloadLink = page.locator('#lesson-author-download');
    const status = page.locator('#lesson-author-status');

    await expect(drawer).toBeVisible();
    await expect(copyButton).toBeFocused();
    await expect(status).toBeHidden();

    for (const locator of [copyButton, downloadLink]) {
      const bounds = await locator.boundingBox();
      expect(bounds.width).toBeGreaterThanOrEqual(44);
      expect(bounds.height).toBeGreaterThanOrEqual(44);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    }

    const overflow = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      drawer: (() => {
        const body = document.querySelector('.lesson-drawer-body');
        return body.scrollWidth - body.clientWidth;
      })(),
    }));
    expect(overflow).toEqual({ doc: 0, drawer: 0 });

    await copyButton.click();
    await expect(status).toBeVisible();
    await expect(status).toContainText(/Starter prompt and live anatomy catalog copied \(\d+ KB\)/);

    const copied = await page.evaluate(() => window.__copiedText);
    expect(copied).toMatch(/^You are authoring an interactive 3D lesson for Brain Atlas/);
    expect(copied).toContain('# Brain Atlas — LLM Lesson Author Pack');
    expect(copied).toContain('region.v1');

    await page.locator('#lesson-drawer-close').click();
    await expect(drawer).toBeHidden();
    await expect(status).toBeHidden();
    expect(threeOrMainRequests).toEqual([]);
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('clipboard denial shows selectable fallback textarea and same-origin pack download', async ({ page }) => { // Tests UI INV-25
  await page.setViewportSize({ width: 1280, height: 844 });
  const errors = monitor(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => { throw new DOMException('denied', 'NotAllowedError'); },
      },
    });
  });

  await page.goto(new URL('?no-webgl=1&make-lesson', BASE_URL).href);
  const copyButton = page.locator('#lesson-author-copy');
  const downloadLink = page.locator('#lesson-author-download');
  await expect(copyButton).toBeFocused();

  await copyButton.click();
  const fallback = page.locator('#lesson-author-status textarea.make-lesson-fallback');
  await expect(fallback).toBeVisible();
  const fallbackText = await fallback.inputValue();
  expect(fallbackText).toMatch(/^You are authoring an interactive 3D lesson for Brain Atlas/);
  expect(fallbackText).toContain('# Brain Atlas — LLM Lesson Author Pack');
  expect(fallbackText).toContain('region.v1');
  expect(await fallback.evaluate((el) => el.readOnly)).toBe(true);

  const href = await downloadLink.getAttribute('href');
  expect(href).toBeTruthy();
  const downloadUrl = new URL(href, BASE_URL);
  expect(downloadUrl.origin).toBe(new URL(BASE_URL).origin);
  expect(downloadUrl.pathname).toMatch(/\.md$/);

  const response = await page.request.get(downloadUrl.href);
  expect(response.status()).toBe(200);
  expect(await response.text()).toContain('# Brain Atlas — LLM Lesson Author Pack');
  expect(errors).toEqual([]);
});
