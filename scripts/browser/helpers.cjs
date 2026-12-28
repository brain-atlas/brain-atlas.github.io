const BASE_URL = process.env.BRAIN_ATLAS_URL ?? 'http://127.0.0.1:5199/';

function monitor(page) {
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(String(error)));
  return errors;
}

async function openImportDialog(page) {
  const dialog = page.locator('#lesson-import-dialog');
  if (await dialog.isVisible()) return dialog;
  const drawer = page.locator('#lesson-drawer');
  if (!await drawer.isVisible()) {
    await page.locator('#lessons-trigger').click();
    await drawer.waitFor({ state: 'visible' });
  }
  await page.locator('#lesson-drawer-open-local').click();
  await dialog.waitFor({ state: 'visible' });
  return dialog;
}

async function openViewerControls(page) {
  const dialog = page.locator('#viewer-controls-dialog');
  if (await dialog.isVisible()) return dialog;
  const atlasTrigger = page.locator('#viewer-controls-trigger');
  const lessonTrigger = page.locator('#lesson-viewer-controls-trigger');
  if (await atlasTrigger.isVisible()) {
    await atlasTrigger.click();
  } else {
    await lessonTrigger.click();
  }
  await dialog.waitFor({ state: 'visible' });
  return dialog;
}

async function closeViewerControls(page) {
  const dialog = page.locator('#viewer-controls-dialog');
  if (!await dialog.isVisible()) return;
  await page.locator('#viewer-controls-close').click();
  await dialog.waitFor({ state: 'hidden' });
}

async function openFullControls(page) {
  await openViewerControls(page);
  const full = page.locator('#viewer-full-controls');
  if (await full.getAttribute('open') === null) {
    await full.locator(':scope > summary').click();
  }
  return full;
}

module.exports = {
  BASE_URL,
  monitor,
  openImportDialog,
  openViewerControls,
  closeViewerControls,
  openFullControls,
};
