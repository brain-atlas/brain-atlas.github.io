const { test, expect } = require('@playwright/test');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { BASE_URL, openImportDialog, openViewerControls, closeViewerControls } = require('./helpers.cjs');

const REPO_ROOT = path.resolve(__dirname, '../..');
const LOCAL_GGUF_DIR = process.env.LOCAL_GGUF_DIR ?? '';
const SCREENSHOT_PATH =
  process.env.ASSISTANT_SCREENSHOT_PATH ?? path.join(os.tmpdir(), 'brain-atlas-llm-drawer.png');
const AI_DISCLOSURE_LABEL = 'AI-generated · may contain mistakes · unreviewed';

const STANDALONE_BIN_CANDIDATES = [
  process.env.STANDALONE_BIN,
  path.join(REPO_ROOT, 'build', 'brain-atlas'),
  path.join(REPO_ROOT, 'dist', 'standalone', 'brain-atlas'),
].filter(Boolean);
const STANDALONE_BIN = STANDALONE_BIN_CANDIDATES.find((candidate) => fs.existsSync(candidate)) ?? null;

const VISUAL_LESSON_FIXTURE = fs.readFileSync(
  path.join(REPO_ROOT, 'test/fixtures/lessons/visual-field-crossing.md'),
  'utf8',
);

const ONE_BY_ONE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

function isExternalNetworkUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  return (
    parsed.hostname !== '127.0.0.1' &&
    parsed.hostname !== 'localhost' &&
    parsed.hostname !== '[::1]'
  );
}

async function attachTelemetry(page) {
  const requests = [];
  const consoleErrors = [];
  const pageErrors = [];

  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__cspViolations.push({
        violatedDirective: event.violatedDirective,
        effectiveDirective: event.effectiveDirective,
        blockedURI: event.blockedURI,
        sourceFile: event.sourceFile,
        lineNumber: event.lineNumber,
      });
    });
  });

  page.on('request', (request) => {
    requests.push(request.url());
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    pageErrors.push(String(error));
  });

  return {
    requests,
    consoleErrors,
    pageErrors,
    getCspViolations: () => page.evaluate(() => window.__cspViolations ?? []),
  };
}

async function openAtlasReady(page, url = BASE_URL) {
  const response = await page.goto(url);
  await page.waitForFunction(() => document.getElementById('app')?.dataset.state === 'ready', null, {
    timeout: 30_000,
  });
  return response;
}

function listGgufShards(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return [];
  let entries;
  try {
    entries = fs.readdirSync(dirPath);
  } catch {
    return [];
  }
  return entries
    .filter((name) => name.toLowerCase().endsWith('.gguf'))
    .sort()
    .map((name) => path.join(dirPath, name));
}

function discoverStandaloneWasmRelativePath() {
  if (process.env.STANDALONE_WASM_PATH) {
    return process.env.STANDALONE_WASM_PATH.replace(/^\/+/, '');
  }
  const assetsDir = path.join(REPO_ROOT, 'internal', 'site', 'dist', 'standalone-assets');
  if (!fs.existsSync(assetsDir)) return null;
  const wasmFile = fs
    .readdirSync(assetsDir)
    .filter((name) => name.endsWith('.wasm'))
    .sort()[0];
  return wasmFile ? `standalone-assets/${wasmFile}` : null;
}

function spawnStandaloneBinary(binPath) {
  return new Promise((resolve, reject) => {
    const child = spawn(binPath, ['-no-open', '-addr', '127.0.0.1:0'], {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        reject(new Error(`Timed out waiting for standalone binary URL. stdout=${stdout} stderr=${stderr}`));
      }
    }, 15_000);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      const match = stdout.match(/http:\/\/127\.0\.0\.1:\d+\//);
      if (match && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ child, url: match[0] });
      }
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (error) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
    });

    child.on('exit', (code, signal) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(
          new Error(
            `Standalone binary exited before printing URL (code=${code}, signal=${signal}). stdout=${stdout} stderr=${stderr}`,
          ),
        );
      }
    });
  });
}

async function stopChildProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => {
    const forceTimer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore if already exited.
      }
    }, 3_000);
    child.once('exit', () => {
      clearTimeout(forceTimer);
      resolve();
    });
    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(forceTimer);
      resolve();
    }
  });
}

test.describe('Local Browser-LLM Assistant & standalone isolation E2E', () => {
  test('1. Pre-opt-in zero-traffic baseline & responsive accessibility', async ({ page }) => {
    const telemetry = await attachTelemetry(page);
    await page.setViewportSize({ width: 390, height: 844 });

    await openAtlasReady(page, BASE_URL);
    await expect(page.locator('#atlas-workspace')).toBeVisible();

    const cloudfrontRequests = () =>
      telemetry.requests.filter((url) => url.includes('d1cnhgeb5miioy.cloudfront.net'));
    const lazyAssistantRequests = () =>
      telemetry.requests.filter((url) => /(?:^|\/)(?:src\/(?:ui\/assistant-panel|llm\/)|assistant-panel-|atlas-grounding-|lesson-composer-)/i.test(url));
    const runtimeWasmRequests = () =>
      telemetry.requests.filter((url) => /wllama|\.wasm|(?:^|\/)runtime-[^/]+\.js|(?:^|\/)src\/llm\/runtime\.js(?:$|[?#])/i.test(url));

    expect(cloudfrontRequests()).toEqual([]);
    expect(lazyAssistantRequests()).toEqual([]);
    expect(runtimeWasmRequests()).toEqual([]);
    expect(telemetry.consoleErrors).toEqual([]);
    expect(telemetry.pageErrors).toEqual([]);
    expect(await telemetry.getCspViolations()).toEqual([]);

    await page.locator('#assistant-trigger').click();
    const drawer = page.locator('#assistant-drawer');
    await expect(drawer).toBeVisible();
    // Non-modal docked panel: no modal backdrop lock, 3D canvas stays unobstructed.
    const isModal = await drawer.evaluate((el) => el.matches(':modal'));
    expect(isModal).toBe(false);
    // Simplified single-input UX: no Explain view button, no starter chips, no bottom summary bar.
    await expect(page.locator('#assistant-run-explain')).toHaveCount(0);
    await expect(page.locator('#assistant-suggestions')).toHaveCount(0);
    await expect(page.locator('#assistant-open-lesson')).toHaveCount(0);
    // Quiet 1-line pre-download footer visible with LICENSE + CHANGES.txt before opt-in.
    const footerNotice = page.locator('#assistant-footer-notice');
    await expect(footerNotice).toBeVisible();
    await expect(footerNotice).toContainText('LICENSE');
    await expect(footerNotice).toContainText('CHANGES.txt');
    // Settings panel hidden behind gear toggle in header.
    const settings = page.locator('#assistant-settings');
    await expect(settings).toBeHidden();
    await page.locator('#assistant-settings-toggle').click();
    await expect(settings).toBeVisible();
    await expect(drawer).toContainText('d1cnhgeb5miioy.cloudfront.net');
    await expect(drawer).toContainText('-addr 127.0.0.1:<port>');

    const modelSelect = page.locator('#assistant-model-select');
    const initialModel = await modelSelect.inputValue();
    expect(['qwen3-1.7b', 'lfm2.5-1.2b']).toContain(initialModel);
    if (initialModel === 'qwen3-1.7b') {
      await expect(page.locator('#assistant-model-meta')).toContainText('Apache License 2.0');
    } else {
      await expect(page.locator('#assistant-model-license-note')).toContainText('$10M');
    }

    const otherModel = initialModel === 'qwen3-1.7b' ? 'lfm2.5-1.2b' : 'qwen3-1.7b';
    const initialLicenseHref = await page.locator('#assistant-license-link').getAttribute('href');
    const initialChangesHref = await page.locator('#assistant-changes-link').getAttribute('href');
    expect(initialLicenseHref).toBe(`https://d1cnhgeb5miioy.cloudfront.net/models/${initialModel}/LICENSE`);
    expect(initialChangesHref).toBe(`https://d1cnhgeb5miioy.cloudfront.net/models/${initialModel}/CHANGES.txt`);

    await modelSelect.selectOption(otherModel);
    if (otherModel === 'lfm2.5-1.2b') {
      await expect(page.locator('#assistant-model-license-note')).toContainText('$10M');
    } else {
      await expect(page.locator('#assistant-model-meta')).toContainText('Apache License 2.0');
    }
    const updatedLicenseHref = await page.locator('#assistant-license-link').getAttribute('href');
    const updatedChangesHref = await page.locator('#assistant-changes-link').getAttribute('href');
    expect(updatedLicenseHref).toBe(`https://d1cnhgeb5miioy.cloudfront.net/models/${otherModel}/LICENSE`);
    expect(updatedChangesHref).toBe(`https://d1cnhgeb5miioy.cloudfront.net/models/${otherModel}/CHANGES.txt`);
    expect(updatedLicenseHref).not.toBe(initialLicenseHref);
    expect(updatedChangesHref).not.toBe(initialChangesHref);

    // Still zero CloudFront, Wllama, WASM, or runtime-* requests before opt-in.
    expect(cloudfrontRequests()).toEqual([]);
    expect(runtimeWasmRequests()).toEqual([]);

    // Fresh healthy Atlas shows strictly 1 visible primary-area action (Create lesson).
    const visibleActionIds = await page.evaluate(() => {
      const container = document.querySelector('#assistant-prompt-wrap .assistant-actions');
      return Array.from(container?.querySelectorAll('button') ?? [])
        .filter((b) => !b.hidden && b.getClientRects().length > 0)
        .map((b) => b.id);
    });
    expect(visibleActionIds).toEqual(['assistant-run-view']);
    await expect(page.locator('#assistant-reset-view')).toBeHidden();

    // Mobile viewport (390x844): zero horizontal overflow & visible assistant buttons >= 44px tall.
    const layoutMetrics = await page.evaluate(() => {
      const buttonIds = [
        'assistant-drawer-close',
        'assistant-settings-toggle',
        'assistant-load-mirror',
        'assistant-load-local',
        'assistant-run-view',
      ];
      const buttons = buttonIds.map((id) => {
        const node = document.getElementById(id);
        const rect = node ? node.getBoundingClientRect() : null;
        return { id, height: rect ? rect.height : 0, width: rect ? rect.width : 0 };
      });
      const footerLinks = Array.from(document.querySelectorAll('#assistant-footer-notice a')).map((a) => {
        const rect = a.getBoundingClientRect();
        return { text: a.textContent, height: rect.height, width: rect.width };
      });
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        buttons,
        footerLinks,
      };
    });

    expect(layoutMetrics.scrollWidth).toBeLessThanOrEqual(layoutMetrics.innerWidth);
    for (const btn of layoutMetrics.buttons) {
      expect(btn.height, `Expected #${btn.id} height >= 44px`).toBeGreaterThanOrEqual(44);
    }
    for (const link of layoutMetrics.footerLinks) {
      expect(link.height, `Expected footer link "${link.text}" height >= 44px`).toBeGreaterThanOrEqual(44);
    }

    // Press Escape -> drawer closes and focus returns to #assistant-trigger.
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(page.locator('#assistant-trigger')).toBeFocused();

    // Zero cookies and zero assistant keys in localStorage and sessionStorage.
    const storageAudit = await page.evaluate(() => {
      const assistantKeyPattern = /assistant|llm|wllama|model|prompt|explain/i;
      const localKeys = Object.keys(localStorage);
      const sessionKeys = Object.keys(sessionStorage);
      return {
        cookie: document.cookie,
        localKeys,
        sessionKeys,
        localAssistantKeys: localKeys.filter((k) => assistantKeyPattern.test(k)),
        sessionAssistantKeys: sessionKeys.filter((k) => assistantKeyPattern.test(k)),
      };
    });
    expect(storageAudit.cookie).toBe('');
    expect(storageAudit.localAssistantKeys).toEqual([]);
    expect(storageAudit.sessionAssistantKeys).toEqual([]);

    expect(telemetry.consoleErrors).toEqual([]);
    expect(telemetry.pageErrors).toEqual([]);
    expect(await telemetry.getCspViolations()).toEqual([]);
  });

  test('2. Strict-CSP local-GGUF E2E (zero external requests)', async ({ page }) => {
    const shards = listGgufShards(LOCAL_GGUF_DIR);
    test.skip(shards.length === 0, `Local GGUF directory unavailable or empty: ${LOCAL_GGUF_DIR}`);
    test.setTimeout(300_000);

    const telemetry = await attachTelemetry(page);
    await page.setViewportSize({ width: 1280, height: 900 });

    await openAtlasReady(page, BASE_URL);
    await expect(page.locator('canvas')).toHaveCount(1);

    await page.locator('#assistant-trigger').click();
    await expect(page.locator('#assistant-drawer')).toBeVisible();
    await page.locator('#assistant-settings-toggle').click();
    await expect(page.locator('#assistant-settings')).toBeVisible();

    // Attach all local .gguf shards via #assistant-load-local -> #assistant-local-files filechooser.
    const [fileChooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.locator('#assistant-load-local').click(),
    ]);
    await fileChooser.setFiles(shards);

    const modelStatus = page.locator('#assistant-model-status');
    await expect(modelStatus).toHaveText(/^Ready (?:on CPU|\(shared-GPU requested; backend unconfirmed\)) — Local GGUF/, {
      timeout: 120_000,
    });
    const readyStatusText = await modelStatus.textContent();

    const promptInput = page.locator('#assistant-prompt');
    const commandStatus = page.locator('#assistant-command-status');
    const promptToken = 'BRAIN_ATLAS_NO_PERSIST_9F42';

    // Deterministic empty-prompt rejection check
    await promptInput.fill('');
    await page.locator('#assistant-run-view').click();
    await expect(commandStatus).toContainText('Enter what you want to explore');

    // Create draft lesson via single primary action -> enters [DRAFT] Lesson in Edit mode
    await promptInput.fill(`Show V1 and LGN [ref: ${promptToken}]`);
    await expect(page.locator('#assistant-run-view')).toBeEnabled();
    await page.locator('#assistant-run-view').click();

    await expect(page.locator('#app')).toHaveAttribute('data-workspace-mode', 'lesson', {
      timeout: 180_000,
    });
    await expect(page.locator('#app')).toHaveAttribute('data-lesson-edit-mode', 'true');
    await expect(page.locator('#lesson-status')).toBeVisible();
    await expect(page.locator('#lesson-intro')).toContainText(AI_DISCLOSURE_LABEL);

    // Reopen drawer to inspect response & capture screenshot
    await page.locator('#assistant-trigger').click();
    await expect(page.locator('#assistant-drawer')).toBeVisible();
    const explanationBadge = page.locator('#assistant-explanation-badge');
    await expect(explanationBadge).toBeVisible();
    await expect(explanationBadge).toHaveText(AI_DISCLOSURE_LABEL);
    const explanationText = ((await page.locator('#assistant-explanation-text').textContent()) ?? '').trim();
    expect(explanationText.length).toBeGreaterThan(0);

    await page.locator('#assistant-explanation-section').scrollIntoViewIfNeeded();
    await page.screenshot({ path: SCREENSHOT_PATH });
    expect(fs.existsSync(SCREENSHOT_PATH)).toBe(true);

    // Undo restores Atlas cleanly
    await page.locator('#assistant-undo-lesson').click();
    await expect(page.locator('#app')).toHaveAttribute('data-workspace-mode', 'atlas', { timeout: 15_000 });
    const createViewStatus = 'draft-created-and-undone';
    const undoAttempted = true;
    const undoStatus = ((await commandStatus.textContent()) ?? '').trim();

    // Post-inference storage hygiene: zero assistant keys, prompt tokens, or generated text
    const postInferenceStorage = await page.evaluate(
      ({ token, generatedSample }) => {
        const assistantKeyPattern = /assistant|llm|wllama|model|prompt|explain/i;
        const scan = (storage) => {
          const keys = Object.keys(storage);
          const badKeys = keys.filter((k) => assistantKeyPattern.test(k));
          const tokenHits = [];
          const sampleHits = [];
          for (const k of keys) {
            const val = String(storage.getItem(k) ?? '');
            if (k.includes(token) || val.includes(token)) tokenHits.push(k);
            if (generatedSample && generatedSample.length >= 24 && val.includes(generatedSample)) {
              sampleHits.push(k);
            }
          }
          return { badKeys, tokenHits, sampleHits };
        };
        return { local: scan(localStorage), session: scan(sessionStorage) };
      },
      { token: promptToken, generatedSample: explanationText.slice(0, 48) },
    );
    expect(postInferenceStorage.local.badKeys).toEqual([]);
    expect(postInferenceStorage.session.badKeys).toEqual([]);
    expect(postInferenceStorage.local.tokenHits).toEqual([]);
    expect(postInferenceStorage.session.tokenHits).toEqual([]);
    expect(postInferenceStorage.local.sampleHits).toEqual([]);
    expect(postInferenceStorage.session.sampleHits).toEqual([]);

    // Confirm model is still loaded before synthetic WebGL context loss.
    await expect(modelStatus).toHaveText(/^Ready (?:on CPU|\(shared-GPU requested; backend unconfirmed\)) — Local GGUF/);

    await page.evaluate(() => {
      const canvas = document.querySelector('canvas');
      if (!canvas) throw new Error('Expected WebGL canvas before dispatching webglcontextlost');
      const event =
        typeof WebGLContextEvent === 'function'
          ? new WebGLContextEvent('webglcontextlost', {
              cancelable: true,
              statusMessage: 'Synthetic WebGL context loss E2E check',
            })
          : new Event('webglcontextlost', { cancelable: true });
      canvas.dispatchEvent(event);
    });

    await expect(modelStatus).toContainText('No model loaded.', {
      timeout: 15_000,
    });
    await expect(commandStatus).toContainText('context was lost');
    await expect(page.locator('#assistant-unload')).toBeDisabled();

    const externalRequests = telemetry.requests.filter(isExternalNetworkUrl);
    const cspViolations = await telemetry.getCspViolations();

    console.log(
      JSON.stringify({
        test: 'local-gguf-e2e',
        shardCount: shards.length,
        readyStatusText,
        explanationChars: explanationText.length,
        createViewStatus,
        undoAttempted,
        undoStatus,
        externalRequestCount: externalRequests.length,
        cspViolationCount: cspViolations.length,
        consoleErrorCount: telemetry.consoleErrors.length,
        pageErrorCount: telemetry.pageErrors.length,
        screenshotPath: SCREENSHOT_PATH,
      }),
    );

    expect(cspViolations).toEqual([]);
    expect(externalRequests).toEqual([]);
    expect(telemetry.pageErrors).toEqual([]);
    expect(telemetry.consoleErrors).toEqual([]);
  });

  test('3. Built standalone Go binary isolation & external HTTPS <img> coexistence', async ({ page }) => {
    test.skip(!STANDALONE_BIN, 'Standalone binary not found (set STANDALONE_BIN or run npm run build:standalone)');
    test.setTimeout(90_000);

    const wasmRelativePath = discoverStandaloneWasmRelativePath();
    expect(wasmRelativePath, 'Expected built .wasm file under internal/site/dist/standalone-assets/').toBeTruthy();

    const telemetry = await attachTelemetry(page);
    await page.setViewportSize({ width: 1280, height: 900 });

    const { child, url: standaloneUrl } = await spawnStandaloneBinary(STANDALONE_BIN);
    try {
      const rootResponse = await openAtlasReady(page, standaloneUrl);
      expect(rootResponse).not.toBeNull();
      const rootHeaders = rootResponse.headers();

      expect(rootHeaders['cross-origin-opener-policy']).toBe('same-origin');
      expect(rootHeaders['cross-origin-embedder-policy']).toBe('credentialless');
      const csp = rootHeaders['content-security-policy'] ?? '';
      expect(csp).toContain("'wasm-unsafe-eval'");
      expect(csp).toContain("worker-src 'self' blob:");
      expect(csp).toContain('https://d1cnhgeb5miioy.cloudfront.net');
      expect(csp).toContain("frame-ancestors 'none'");

      const crossOriginIsolated = await page.evaluate(() => window.crossOriginIsolated);
      expect(crossOriginIsolated).toBe(true);

      const wasmUrl = new URL(wasmRelativePath, standaloneUrl).href;
      const wasmResponse = await page.request.get(wasmUrl);
      expect(wasmResponse.status()).toBe(200);
      const wasmHeaders = wasmResponse.headers();
      expect(wasmHeaders['content-type']).toBe('application/wasm');
      expect(wasmHeaders['cross-origin-opener-policy']).toBe('same-origin');
      expect(wasmHeaders['cross-origin-embedder-policy']).toBe('credentialless');

      // Intercept external HTTPS image with NO Cross-Origin-Resource-Policy header.
      const imageUrl = 'https://images.example.test/figure.png';
      let interceptedImageCount = 0;
      await page.route(imageUrl, async (route) => {
        interceptedImageCount += 1;
        await route.fulfill({
          status: 200,
          contentType: 'image/png',
          body: ONE_BY_ONE_PNG,
        });
      });

      const lessonWithHttpsImage = VISUAL_LESSON_FIXTURE.replace(
        'https://example.org/retinotopy.png',
        imageUrl,
      ).replace('visual: atlas', 'visual: retinotopy-diagram');

      await openImportDialog(page);
      await page.locator('#lesson-import-source').fill(lessonWithHttpsImage);
      await page.locator('#lesson-import-validate').click();
      await expect(page.locator('#lesson-import-result')).toContainText('images.example.test');
      await expect(page.locator('#lesson-import-open')).toBeEnabled();
      await page.locator('#lesson-import-open').click();

      await expect(page.locator('#lesson-title')).toHaveText('How visual fields cross');
      await expect(page.locator('#supplementary-visual')).toHaveAttribute('data-state', 'loaded', {
        timeout: 15_000,
      });

      const imgMetrics = await page.locator('#supplementary-image').evaluate((img) => ({
        complete: img.complete,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        src: img.currentSrc || img.src,
      }));
      expect(interceptedImageCount).toBeGreaterThanOrEqual(1);
      expect(imgMetrics.complete).toBe(true);
      expect(imgMetrics.naturalWidth).toBeGreaterThan(0);

      const cspViolations = await telemetry.getCspViolations();

      console.log(
        JSON.stringify({
          test: 'standalone-isolation-and-https-img',
          standaloneBin: STANDALONE_BIN,
          standaloneUrl,
          crossOriginIsolated,
          wasmRelativePath,
          wasmStatus: wasmResponse.status(),
          wasmContentType: wasmHeaders['content-type'],
          wasmCoop: wasmHeaders['cross-origin-opener-policy'],
          wasmCoep: wasmHeaders['cross-origin-embedder-policy'],
          imgMetrics,
          cspViolationCount: cspViolations.length,
          consoleErrorCount: telemetry.consoleErrors.length,
          pageErrorCount: telemetry.pageErrors.length,
        }),
      );

      expect(cspViolations).toEqual([]);
      expect(telemetry.pageErrors).toEqual([]);
      expect(telemetry.consoleErrors).toEqual([]);
    } finally {
      await stopChildProcess(child);
    }
  });

  test('4. Responsive topbar and stage-header sweep across Atlas and Lesson', async ({ page }) => {
    test.setTimeout(180_000);
    const telemetry = await attachTelemetry(page);
    const widths = [320, 351, 375, 390, 414, 430, 700, 768, 981, 1024];

    const auditHeader = async (mode, width) => {
      const report = await page.evaluate(() => {
        const isVisible = (el) => {
          if (!el || el.hidden) return false;
          const style = getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') return false;
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && el.getClientRects().length > 0;
        };
        const overlapArea = (a, b) => {
          const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
          const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
          return x * y;
        };
        const topbarIds = [
          'mode-atlas-btn',
          'mode-lesson-btn',
          'lesson-close-btn',
          'lesson-actions-trigger',
          'lessons-trigger',
          'assistant-trigger',
        ];
        const brand = document.querySelector('.brand');
        const items = [];
        if (isVisible(brand)) items.push({ id: 'brand', rect: brand.getBoundingClientRect().toJSON() });
        for (const id of topbarIds) {
          const el = document.getElementById(id);
          if (isVisible(el)) {
            items.push({ id, rect: el.getBoundingClientRect().toJSON() });
          }
        }
        const topbarOverlaps = [];
        for (let i = 0; i < items.length; i += 1) {
          for (let j = i + 1; j < items.length; j += 1) {
            const area = overlapArea(items[i].rect, items[j].rect);
            if (area > 0.5) {
              topbarOverlaps.push({ a: items[i].id, b: items[j].id, area });
            }
          }
        }
        const stageHeader = document.getElementById('lesson-stage-header');
        const stageHeading = document.getElementById('stage-heading');
        const stageActions = document.querySelector('.stage-actions');
        const stageOverlap = isVisible(stageHeader) && isVisible(stageHeading) && isVisible(stageActions)
          ? overlapArea(stageHeading.getBoundingClientRect(), stageActions.getBoundingClientRect())
          : 0;
        const assistantBtn = document.getElementById('assistant-trigger');
        return {
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          topbarOverlaps,
          stageOverlap,
          assistantVisible: isVisible(assistantBtn),
          assistantHeight: assistantBtn.getBoundingClientRect().height,
        };
      });

      expect(report.overflow, `${mode}@${width} horizontal overflow`).toBe(0);
      expect(report.topbarOverlaps, `${mode}@${width} topbar overlaps`).toEqual([]);
      expect(report.stageOverlap, `${mode}@${width} stage header overlap`).toBe(0);
      expect(report.assistantVisible, `${mode}@${width} #assistant-trigger visible`).toBe(true);
      expect(report.assistantHeight, `${mode}@${width} #assistant-trigger height`).toBeGreaterThanOrEqual(44);
    };

    for (const width of widths) {
      const height = width <= 350 ? 568 : 844;
      await page.setViewportSize({ width, height });
      await openAtlasReady(page);
      await auditHeader('atlas', width);

      await page.locator('#lessons-trigger').click();
      await page.locator('[data-start-lesson="retina-to-v1"]').click();
      await expect(page.locator('#lesson-title')).toBeVisible();
      await auditHeader('lesson', width);

      await page.locator('#mode-atlas-btn').click();
      await expect(page.locator('#active-lesson-pill')).toBeVisible();
      await auditHeader('atlas-paused', width);

      if (width === 390 || width === 320 || width === 981) {
        await page.locator('#assistant-trigger').click();
        await expect(page.locator('#assistant-drawer')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#assistant-trigger')).toBeFocused();
      }
    }

    // Desktop Atlas floating dock non-overlap checks
    for (const width of [1440, 981]) {
      await page.setViewportSize({ width, height: 900 });
      await openAtlasReady(page);
      await page.locator('#assistant-trigger').click();
      await expect(page.locator('#assistant-drawer')).toBeVisible();
      const drawerMetrics = await page.evaluate(() => {
        const ms = document.getElementById('model-sources-trigger').getBoundingClientRect();
        const vc = document.getElementById('viewer-controls-trigger').getBoundingClientRect();
        const stage = document.getElementById('stage').getBoundingClientRect();
        const drawer = document.getElementById('assistant-drawer').getBoundingClientRect();
        return { msRight: ms.right, vcRight: vc.right, stageRight: stage.right, drawerLeft: drawer.left };
      });
      expect(drawerMetrics.msRight, `assistant@${width} Model & sources`).toBeLessThanOrEqual(drawerMetrics.drawerLeft + 1);
      expect(drawerMetrics.vcRight, `assistant@${width} Viewer controls`).toBeLessThanOrEqual(drawerMetrics.drawerLeft + 1);
      expect(drawerMetrics.stageRight, `assistant@${width} Stage`).toBeLessThanOrEqual(drawerMetrics.drawerLeft + 1);
      await page.keyboard.press('Escape');
      await expect(page.locator('#assistant-drawer')).toBeHidden();
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('#model-sources-trigger').click();
    await expect(page.locator('#fidelity-panel')).toBeVisible();
    const fidelityMetrics = await page.evaluate(() => {
      const ms = document.getElementById('model-sources-trigger').getBoundingClientRect();
      const vc = document.getElementById('viewer-controls-trigger').getBoundingClientRect();
      const fp = document.getElementById('fidelity-panel').getBoundingClientRect();
      return { msRight: ms.right, vcRight: vc.right, fpLeft: fp.left };
    });
    expect(fidelityMetrics.msRight).toBeLessThanOrEqual(fidelityMetrics.fpLeft + 1);
    expect(fidelityMetrics.vcRight).toBeLessThanOrEqual(fidelityMetrics.fpLeft + 1);
    await page.locator('#fidelity-close').click();

    const cspViolations = await telemetry.getCspViolations();
    expect(cspViolations).toEqual([]);
    expect(telemetry.pageErrors).toEqual([]);
    expect(telemetry.consoleErrors).toEqual([]);
  });
});
