import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { applySceneCommands } from '../src/lesson/commands.js';
import { normalizeSceneSnapshot } from '../src/lesson/scene-state.js';
import { compileSchema } from '../src/lesson/schema-validator.js';
import {
  ALLOWED_ASSISTANT_COMMANDS,
  ASSISTANT_COMMAND_SCHEMA,
  buildAtlasGenerationSchema,
  classifyAssistantIntent,
  createAtlasCommandAgent,
  expandIsolatedPlanCommands,
  resolveAtlasVocabulary,
  validateAtlasAssistantCommands,
} from '../src/llm/atlas-assistant.js';
import {
  CommandAgent,
  createDiagnosticEnvelope,
  diagnosticFingerprint,
  formatDiagnosticsCompact,
} from '../src/llm/command-agent.js';
import { createAtlasGrounding } from '../src/llm/atlas-grounding.js';
import { createBrowserLlmRuntime } from '../src/llm/runtime.js';
import { compileViewIntent } from '../src/llm/view-intent.js';
import { readAtlasState, writeAtlasState } from '../src/ui/atlas-storage.js';
import { createAtlasExploreSnapshot } from '../src/ui/explore-session.js';
import { loadBaseCatalog, loadProductionCatalog } from './helpers/catalog.js';

function createBaseSnapshot(catalog, { controlsMode = 'look' } = {}) {
  return normalizeSceneSnapshot(
    {
      id: 'atlas-home',
      visual: 'atlas',
      camera: 'home',
      show: [
        'layer.cortex',
        'layer.swm',
        'pathway.anterior',
        'pathway.optic-radiation',
        'region.lgn',
        'region.v1',
        'region.v2',
        'region.mt',
        'tract.ilf',
        'tract.ifof',
      ],
      controls: { mode: controlsMode },
      layout: 'dominant',
    },
    catalog,
  );
}

function makeMockLlm(responses) {
  let index = 0;
  const calls = [];
  return {
    calls,
    async generateStructured(messages, schema, options) {
      calls.push({
        messages: structuredClone(messages),
        schema,
        options,
      });
      const step = responses[Math.min(index, responses.length - 1)];
      index += 1;
      if (typeof step === 'function') {
        return step(messages, schema, options);
      }
      if (step instanceof Error) {
        throw step;
      }
      return step;
    },
  };
}

test('createDiagnosticEnvelope and formatDiagnosticsCompact handle clean and error envelopes', () => {
  const clean = createDiagnosticEnvelope([]);
  assert.equal(clean.ok, true);
  assert.deepEqual(clean.summary, { errors: 0, warnings: 0 });
  assert.equal(formatDiagnosticsCompact(clean), '{"ok":true}');

  const cleanWithMeta = createDiagnosticEnvelope([], {
    tool: 'validate',
    elapsedMs: 4,
    metrics: { checked: 2 },
  });
  assert.equal(cleanWithMeta.ok, true);
  assert.equal(cleanWithMeta.tool, 'validate');
  assert.equal(cleanWithMeta.summary.elapsedMs, 4);
  assert.equal(formatDiagnosticsCompact(cleanWithMeta), '{"ok":true,"metrics":{"checked":2}}');

  const failed = createDiagnosticEnvelope(
    [
      {
        code: 'UNKNOWN_ENTITY',
        path: '/commands/0/entity',
        target: 'region.fake',
        message: 'unknown entity ID: region.fake',
        hint: 'Use region.v1 instead',
      },
      {
        code: 'MINOR_NOTE',
        severity: 'warning',
        message: 'informational warning',
      },
    ],
    { strictFailed: true },
  );
  assert.equal(failed.ok, false);
  assert.equal(failed.strictFailed, true);
  assert.deepEqual(failed.summary, { errors: 1, warnings: 1 });
  const text = formatDiagnosticsCompact(failed);
  assert.match(text, /\[STRICT_ROLLBACK\]/);
  assert.match(text, /\[ERROR\] UNKNOWN_ENTITY \(target=region\.fake path=\/commands\/0\/entity\): unknown entity ID: region\.fake \| hint: Use region\.v1 instead/);
  assert.match(text, /\[WARNING\] MINOR_NOTE: informational warning/);
});

test('CommandAgent validates constructor arguments and ASSISTANT_COMMAND_SCHEMA compiles CSP-safely', () => {
  assert.equal(Object.isFrozen(ALLOWED_ASSISTANT_COMMANDS), true);
  assert.deepEqual(ALLOWED_ASSISTANT_COMMANDS, [
    'camera.set',
    'visibility.set',
    'hemispheres.set-global',
    'hemispheres.set-entity',
    'fibre-filter.set',
    'cutaway.set',
    'material.set',
    'playback.set',
    'selection.set',
    'turntable.set',
  ]);

  // Must compile directly with the CSP-safe recursive validator
  const validateCommand = compileSchema(ASSISTANT_COMMAND_SCHEMA);
  assert.equal(validateCommand({ type: 'cutaway.set', position: 40 }), true);
  assert.equal(validateCommand({ type: 'scene.replace', snapshot: {} }), false);

  for (const badTurns of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '1']) {
    assert.throws(
      () =>
        new CommandAgent({
          name: 'test',
          commandSchema: ASSISTANT_COMMAND_SCHEMA,
          validate: () => [],
          maxRepairTurns: badTurns,
        }),
      RangeError,
    );
  }
});

test('all 10 allowlisted commands validate and apply cleanly against the real Brain Atlas catalog', async () => {
  const catalog = await loadBaseCatalog();
  let current = createBaseSnapshot(catalog, { controlsMode: 'look' });
  const ventralPreset = catalog.fibreFilterPresetsById['fibre-filter.ventral'];

  const allTenCommands = [
    { type: 'camera.set', camera: 'posterior' },
    { type: 'visibility.set', entity: 'region.v1', visible: false },
    { type: 'hemispheres.set-global', L: true, R: false },
    { type: 'hemispheres.set-entity', entity: 'tract.ilf', L: true, R: false },
    {
      type: 'fibre-filter.set',
      preset: 'fibre-filter.ventral',
      mode: ventralPreset.query.mode,
      setA: [...ventralPreset.query.setA],
      setB: [...ventralPreset.query.setB],
      display: 'highlight',
      contextOpacity: 0.2,
    },
    { type: 'cutaway.set', position: 45 },
    { type: 'material.set', tissueOpacity: 0.35 },
    { type: 'playback.set', playing: false, speed: 90, settled: true },
    {
      type: 'selection.set',
      selected: 'region.lgn',
      emphasized: ['region.lgn:L', 'tract.ilf'],
      subparts: ['anterior.crossing'],
      strength: 0.75,
    },
    { type: 'turntable.set', speedDegPerSec: 6 },
  ];

  // Validate individually and as a combined batch without mutating base snapshot
  const beforeSerialized = JSON.stringify(current);
  for (const cmd of allTenCommands) {
    const diags = validateAtlasAssistantCommands([cmd], { snapshot: current, catalog });
    assert.deepEqual(diags, [], `Expected ${cmd.type} to validate cleanly`);
  }
  assert.deepEqual(
    validateAtlasAssistantCommands(allTenCommands, { snapshot: current, catalog }),
    [],
  );
  assert.equal(JSON.stringify(current), beforeSerialized);

  // Execute through createAtlasCommandAgent in typed ViewIntent mode
  const appliedBatches = [];
  const assistant = createAtlasCommandAgent({
    getSnapshot: () => current,
    getCatalog: () => catalog,
    applyCommands: (cmds) => {
      appliedBatches.push(cmds);
      current = applySceneCommands(current, cmds, catalog);
    },
  });

  const plan1 = await assistant.plan(
    makeMockLlm([
      {
        value: {
          intent: {
            action: 'compound',
            steps: [
              { action: 'camera', preset: 'posterior' },
              { action: 'hide', entities: ['region.v1'] },
              { action: 'hemisphere', scope: 'global', entities: [], side: 'L' },
              { action: 'filter_preset', preset: 'fibre-filter.ventral' },
            ],
          },
          explanation: 'Configured posterior left ventral view.',
        },
        rawText: '{}',
        metrics: { completionTokens: 60, finishReason: 'stop' },
      },
    ]),
    'Posterior view, hide V1, left hemisphere globally, and ventral fibre filter',
    {},
  );
  assert.equal(plan1.ok, true);
  assert.equal(plan1.applied, true);
  assert.equal(plan1.turnsUsed, 1);

  const plan2 = await assistant.plan(
    makeMockLlm([
      {
        value: {
          intent: {
            action: 'compound',
            steps: [
              { action: 'hemisphere', scope: 'entity', entities: ['tract.ilf'], side: 'L' },
              { action: 'cutaway', position: 45 },
              { action: 'material', tissueOpacity: 0.35 },
              { action: 'playback', playing: false, speed: 90, settled: true },
            ],
          },
          explanation: 'Adjusted ILF hemisphere, cutaway, opacity, and playback.',
        },
        rawText: '{}',
      },
    ]),
    'Set left ILF hemisphere, cutaway 45, opacity 0.35, and pause playback at speed 90 settled',
    {},
  );
  assert.equal(plan2.ok, true);
  assert.equal(plan2.applied, true);

  const plan3 = await assistant.plan(
    makeMockLlm([
      {
        value: {
          intent: {
            action: 'compound',
            steps: [
              {
                action: 'select',
                selected: 'region.lgn',
                emphasized: ['region.lgn:L', 'tract.ilf'],
                strength: 0.75,
              },
              { action: 'turntable', speedDegPerSec: 6 },
            ],
          },
          explanation: 'Selected LGN and enabled turntable.',
        },
        rawText: '{}',
      },
    ]),
    'Select LGN with emphasis on LGN and ILF and set turntable speed 6',
    {},
  );
  assert.equal(plan3.ok, true);
  assert.equal(plan3.applied, true);
  assert.equal(appliedBatches.length, 3);
  assert.deepEqual(current.camera.position, catalog.cameraPresets.posterior.position);
  assert.equal(current.visibility.entities.includes('region.v1'), false);
  assert.deepEqual(current.hemispheres.global, { L: true, R: false });
  assert.deepEqual(current.hemispheres.entities['tract.ilf'], { L: true, R: false });
  assert.equal(current.fibreFilter.preset, 'fibre-filter.ventral');
  assert.equal(current.cutaway.position, 45);
  assert.equal(current.material.tissueOpacity, 0.35);
  assert.deepEqual(current.playback, { playing: false, speed: 90, settled: true });
  assert.equal(current.selection.selected, 'region.lgn');
  assert.equal(current.turntable.speedDegPerSec, 6);
});

test('all 4 banned commands fail closed in validator and CommandAgent with zero applyCommands calls', async () => {
  const catalog = await loadBaseCatalog();
  const base = createBaseSnapshot(catalog);

  const bannedCommands = [
    { type: 'scene.replace', snapshot: base },
    { type: 'visual.set', visual: 'atlas', layout: 'detail' },
    { type: 'controls.set', mode: 'guided' },
    { type: 'annotations.set', labels: ['region.v1'], markers: [] },
  ];

  for (const cmd of bannedCommands) {
    const diags = validateAtlasAssistantCommands([cmd], { snapshot: base, catalog });
    assert.equal(diags.length, 1);
    assert.equal(diags[0].code, 'ASSISTANT_COMMAND_DISALLOWED');
    assert.equal(diags[0].target, cmd.type);

    let applyCalls = 0;
    const assistant = createAtlasCommandAgent({
      getSnapshot: () => base,
      getCatalog: () => catalog,
      applyCommands: () => {
        applyCalls += 1;
      },
      maxRepairTurns: 0,
    });
    const llm = makeMockLlm([
      {
        value: { commands: [cmd], explanation: 'Trying banned command.' },
        rawText: JSON.stringify({ commands: [cmd], explanation: 'Trying banned command.' }),
      },
    ]);
    const res = await assistant.plan(llm, 'Do banned thing');
    assert.equal(res.ok, false);
    assert.equal(res.applied, false);
    assert.deepEqual(res.commands, []);
    assert.equal(applyCalls, 0);
    assert.equal(assistant.canUndo(), false);
  }
});

test('hallucinated IDs, invalid numeric ranges, non-bilateral hemispheres, and >20 commands fail closed', async () => {
  const catalog = await loadBaseCatalog();
  const base = createBaseSnapshot(catalog);

  const invalidCases = [
    ['hallucinated entity', [{ type: 'visibility.set', entity: 'region.nonexistent', visible: true }]],
    ['hallucinated camera preset', [{ type: 'camera.set', camera: 'orbit-mars' }]],
    ['hallucinated fibre-filter preset', [{ type: 'fibre-filter.set', preset: 'fibre-filter.fake', mode: 'all', setA: [], setB: [] }]],
    ['hallucinated fibre-filter selector', [{ type: 'fibre-filter.set', preset: null, mode: 'touches-any', setA: ['region.fake'], setB: [] }]],
    ['hallucinated selection entity', [{ type: 'selection.set', selected: 'region.ghost', emphasized: [], strength: 0.5 }]],
    ['non-bilateral entity hemisphere', [{ type: 'hemispheres.set-entity', entity: 'pathway.anterior', L: true, R: false }]],
    ['global-only entity hemisphere', [{ type: 'hemispheres.set-entity', entity: 'layer.swm', L: true, R: false }]],
    ['cutaway > 100', [{ type: 'cutaway.set', position: 120 }]],
    ['cutaway < 0', [{ type: 'cutaway.set', position: -5 }]],
    ['tissueOpacity > 1', [{ type: 'material.set', tissueOpacity: 1.5 }]],
    ['tissueOpacity < 0', [{ type: 'material.set', tissueOpacity: -0.1 }]],
    ['playback speed < 15', [{ type: 'playback.set', playing: true, speed: 5, settled: false }]],
    ['playback speed > 160', [{ type: 'playback.set', playing: true, speed: 240, settled: false }]],
    ['selection strength > 1', [{ type: 'selection.set', selected: null, emphasized: [], strength: 1.5 }]],
    ['turntable speed > 20', [{ type: 'turntable.set', speedDegPerSec: 30 }]],
    ['turntable speed < -20', [{ type: 'turntable.set', speedDegPerSec: -25 }]],
    ['fibre-filter contextOpacity > 0.5', [{ type: 'fibre-filter.set', preset: null, mode: 'all', setA: [], setB: [], contextOpacity: 0.9 }]],
  ];

  for (const [label, cmds] of invalidCases) {
    const diags = validateAtlasAssistantCommands(cmds, { snapshot: base, catalog });
    assert.ok(diags.length > 0, `Expected failure for ${label}`);
    assert.ok(diags.every((d) => d.severity === 'error'));
  }

  // > 20 commands rejected
  const twentyOne = Array.from({ length: 21 }, (_, idx) => ({
    type: 'cutaway.set',
    position: idx,
  }));
  const limitDiags = validateAtlasAssistantCommands(twentyOne, { snapshot: base, catalog });
  assert.equal(limitDiags.length, 1);
  assert.equal(limitDiags[0].code, 'ASSISTANT_COMMAND_LIMIT_EXCEEDED');
  assert.equal(limitDiags[0].measured, 21);
  assert.equal(limitDiags[0].limit, 20);
});

test('bounded repair turns invalid attempt 1 into valid attempt 2 and exhausted repair fails closed', async () => {
  const catalog = await loadBaseCatalog();
  let current = createBaseSnapshot(catalog);
  let applyCount = 0;

  const assistant = createAtlasCommandAgent({
    getSnapshot: () => current,
    getCatalog: () => catalog,
    applyCommands: (cmds) => {
      applyCount += 1;
      current = applySceneCommands(current, cmds, catalog);
    },
    maxRepairTurns: 1,
  });

  // Attempt 1 hallucinates region.v99; attempt 2 repairs to region.v1
  const repairLlm = makeMockLlm([
    {
      value: {
        intent: { action: 'hide', entities: ['region.v99'] },
        explanation: 'Hide V99.',
      },
      rawText: '{"intent":{"action":"hide","entities":["region.v99"]},"explanation":"Hide V99."}',
    },
    {
      value: {
        intent: { action: 'hide', entities: ['region.v1'] },
        explanation: 'Hide V1.',
      },
      rawText: '{"intent":{"action":"hide","entities":["region.v1"]},"explanation":"Hide V1."}',
      metrics: { finishReason: 'stop', completionTokens: 32 },
    },
  ]);

  const repaired = await assistant.plan(repairLlm, 'Hide V1');
  assert.equal(repaired.ok, true);
  assert.equal(repaired.applied, true);
  assert.equal(repaired.turnsUsed, 2);
  assert.equal(applyCount, 1);
  assert.equal(current.visibility.entities.includes('region.v1'), false);
  // Confirm repair prompt contained the diagnostic about region.v99
  assert.equal(repairLlm.calls.length, 2);
  const repairUserMsg = repairLlm.calls[1].messages.at(-1).content;
  assert.match(repairUserMsg, /region\.v99/);

  // Exhausted repair fails closed without applying
  const beforeFailed = current;
  const exhaustedLlm = makeMockLlm([
    {
      value: {
        intent: { action: 'camera', preset: 'bad-view-1' },
        explanation: 'Try 1',
      },
      rawText: '{"intent":{"action":"camera","preset":"bad-view-1"},"explanation":"Try 1"}',
    },
    {
      value: {
        intent: { action: 'camera', preset: 'bad-view-2' },
        explanation: 'Try 2',
      },
      rawText: '{"intent":{"action":"camera","preset":"bad-view-2"},"explanation":"Try 2"}',
    },
  ]);

  const failed = await assistant.plan(exhaustedLlm, 'Show bad view');
  assert.equal(failed.ok, false);
  assert.equal(failed.applied, false);
  assert.deepEqual(failed.commands, []);
  assert.equal(failed.turnsUsed, 2);
  assert.ok(failed.diagnostics.length > 0);
  assert.equal(applyCount, 1);
  assert.equal(current, beforeFailed);
});

test('truncation (finishReason: length) maps to actionable diagnostic and can repair or fail closed', async () => {
  const catalog = await loadBaseCatalog();
  const base = createBaseSnapshot(catalog);

  // Case 1: generateStructured throws error annotated with finishReason: 'length'
  const thrownErr = new Error('Structured output was not valid JSON.');
  thrownErr.metrics = { finishReason: 'length', completionTokens: 512 };
  thrownErr.rawText = '{"commands":[{"type":"cutaway.set","position":50';

  let applyCalls = 0;
  const assistant = createAtlasCommandAgent({
    getSnapshot: () => base,
    getCatalog: () => catalog,
    applyCommands: () => {
      applyCalls += 1;
    },
    maxRepairTurns: 0,
  });

  const resThrown = await assistant.plan(makeMockLlm([thrownErr]), 'Cutaway 50%');
  assert.equal(resThrown.ok, false);
  assert.equal(resThrown.applied, false);
  assert.deepEqual(resThrown.commands, []);
  assert.equal(resThrown.diagnostics[0].code, 'COMMAND_OUTPUT_TRUNCATED');
  assert.equal(
    resThrown.diagnostics[0].message,
    'Output truncated at max tokens before completing valid JSON.',
  );
  assert.equal(resThrown.metrics?.finishReason, 'length');
  assert.equal(applyCalls, 0);

  // Case 2: generateStructured resolves with incomplete value and finishReason: 'length', then repairs
  const assistantWithRepair = createAtlasCommandAgent({
    getSnapshot: () => base,
    getCatalog: () => catalog,
    applyCommands: () => {
      applyCalls += 1;
    },
    maxRepairTurns: 1,
  });

  const llmResolvedTrunc = makeMockLlm([
    {
      value: { intent: { action: 'cutaway', position: 30 } }, // missing required 'explanation' due to truncation
      rawText: '{"intent":{"action":"cutaway","position":30}',
      metrics: { finishReason: 'length', completionTokens: 512 },
    },
    {
      value: {
        intent: { action: 'cutaway', position: 30 },
        explanation: 'Set cutaway to 30%.',
      },
      rawText: '{"intent":{"action":"cutaway","position":30},"explanation":"Set cutaway to 30%."}',
      metrics: { finishReason: 'stop', completionTokens: 25 },
    },
  ]);

  const resRepaired = await assistantWithRepair.plan(llmResolvedTrunc, 'Cutaway 30%');
  assert.equal(resRepaired.ok, true);
  assert.equal(resRepaired.applied, true);
  assert.equal(resRepaired.turnsUsed, 2);
  assert.equal(applyCalls, 1);
  assert.match(
    llmResolvedTrunc.calls[1].messages.at(-1).content,
    /truncated at max tokens/i,
  );
});

test('AbortSignal aborts cleanly without applying commands', async () => {
  const catalog = await loadBaseCatalog();
  const base = createBaseSnapshot(catalog);
  let applyCalls = 0;

  const assistant = createAtlasCommandAgent({
    getSnapshot: () => base,
    getCatalog: () => catalog,
    applyCommands: () => {
      applyCalls += 1;
    },
  });

  // Pre-aborted signal
  const preAborted = new AbortController();
  preAborted.abort();
  const llmNeverCalled = makeMockLlm([]);
  await assert.rejects(
    () => assistant.plan(llmNeverCalled, 'Set cutaway 50', { signal: preAborted.signal }),
    (err) => err && err.name === 'AbortError',
  );
  assert.equal(llmNeverCalled.calls.length, 0);
  assert.equal(applyCalls, 0);

  // Aborted mid-flight during generateStructured
  const midController = new AbortController();
  const llmMidAbort = makeMockLlm([
    async () => {
      midController.abort();
      return {
        value: {
          intent: { action: 'cutaway', position: 50 },
          explanation: 'Set cutaway.',
        },
        rawText: '{"intent":{"action":"cutaway","position":50},"explanation":"Set cutaway."}',
      };
    },
  ]);
  await assert.rejects(
    () => assistant.plan(llmMidAbort, 'Set cutaway 50', { signal: midController.signal }),
    (err) => err && err.name === 'AbortError',
  );
  assert.equal(applyCalls, 0);
  assert.equal(assistant.canUndo(), false);
});

test('in-memory Undo stack enforces maxUndo cap, supports restoreSnapshot & fallback, and never touches localStorage', async () => {
  const catalog = await loadBaseCatalog();
  let current = createBaseSnapshot(catalog);

  // Guard globalThis.localStorage and sessionStorage to fail if touched
  const prevLocal = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const prevSession = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('localStorage must not be accessed');
    },
  });
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    get() {
      throw new Error('sessionStorage must not be accessed');
    },
  });

  try {
    const restoredHistory = [];
    const assistant = createAtlasCommandAgent({
      getSnapshot: () => current,
      getCatalog: () => catalog,
      applyCommands: (cmds) => {
        current = applySceneCommands(current, cmds, catalog);
      },
      restoreSnapshot: (snap) => {
        restoredHistory.push(snap);
        current = snap;
      },
      maxUndo: 2,
    });

    assert.equal(assistant.canUndo(), false);
    assert.equal(assistant.getUndoDepth(), 0);
    assert.deepEqual(await assistant.undoLast(), { ok: false });

    // autoApply: false must NOT push undo
    const dryRunLlm = makeMockLlm([
      {
        value: { intent: { action: 'cutaway', position: 10 }, explanation: 'Preview.' },
        rawText: '{"intent":{"action":"cutaway","position":10},"explanation":"Preview."}',
      },
    ]);
    const dryRes = await assistant.plan(dryRunLlm, 'Preview cutaway', { autoApply: false });
    assert.equal(dryRes.ok, true);
    assert.equal(dryRes.applied, false);
    assert.equal(assistant.getUndoDepth(), 0);

    // No-op already_satisfied must NOT push undo
    const emptyLlm = makeMockLlm([
      {
        value: {
          intent: { action: 'already_satisfied', reason: 'Already matches.' },
          explanation: 'Nothing to do.',
        },
        rawText: '{"intent":{"action":"already_satisfied","reason":"Already matches."},"explanation":"Nothing to do."}',
      },
    ]);
    const emptyRes = await assistant.plan(emptyLlm, 'No-op');
    assert.equal(emptyRes.ok, true);
    assert.equal(emptyRes.noChangeReason, 'already_satisfied');
    assert.equal(assistant.getUndoDepth(), 0);

    // Apply 3 plans with maxUndo = 2 -> oldest (cutaway=0) evicted; stack holds [10, 20]
    for (const pos of [10, 20, 30]) {
      const llm = makeMockLlm([
        {
          value: { intent: { action: 'cutaway', position: pos }, explanation: `Cutaway ${pos}` },
          rawText: JSON.stringify({
            intent: { action: 'cutaway', position: pos },
            explanation: `Cutaway ${pos}`,
          }),
        },
      ]);
      const res = await assistant.plan(llm, `Set cutaway to ${pos}`);
      assert.equal(res.ok, true);
      assert.equal(res.applied, true);
    }

    assert.equal(current.cutaway.position, 30);
    assert.equal(assistant.canUndo(), true);
    assert.equal(assistant.getUndoDepth(), 2);

    const undo1 = await assistant.undoLast();
    assert.equal(undo1.ok, true);
    assert.equal(undo1.restored.cutaway.position, 20);
    assert.equal(current.cutaway.position, 20);
    assert.equal(assistant.getUndoDepth(), 1);

    const undo2 = await assistant.undoLast();
    assert.equal(undo2.ok, true);
    assert.equal(undo2.restored.cutaway.position, 10);
    assert.equal(current.cutaway.position, 10);
    assert.equal(assistant.getUndoDepth(), 0);
    assert.equal(assistant.canUndo(), false);
    assert.equal(restoredHistory.length, 2);

    // clearUndo empties stack
    await assistant.plan(
      makeMockLlm([
        {
          value: { intent: { action: 'cutaway', position: 55 }, explanation: 'Cutaway 55' },
          rawText: '{"intent":{"action":"cutaway","position":55},"explanation":"Cutaway 55"}',
        },
      ]),
      'Cutaway 55',
    );
    assert.equal(assistant.getUndoDepth(), 1);
    assistant.clearUndo();
    assert.equal(assistant.getUndoDepth(), 0);
    assert.equal(assistant.canUndo(), false);

    // Fallback without restoreSnapshot sends scene.replace to applyCommands
    const receivedFallbackCmds = [];
    const fallbackAssistant = createAtlasCommandAgent({
      getSnapshot: () => current,
      getCatalog: () => catalog,
      applyCommands: (cmds) => {
        receivedFallbackCmds.push(cmds);
        current = applySceneCommands(current, cmds, catalog);
      },
    });
    await fallbackAssistant.plan(
      makeMockLlm([
        {
          value: { intent: { action: 'cutaway', position: 70 }, explanation: 'Cutaway 70' },
          rawText: '{"intent":{"action":"cutaway","position":70},"explanation":"Cutaway 70"}',
        },
      ]),
      'Cutaway 70',
    );
    assert.equal(current.cutaway.position, 70);
    const fallbackUndo = await fallbackAssistant.undoLast();
    assert.equal(fallbackUndo.ok, true);
    assert.equal(current.cutaway.position, 55);
    assert.equal(receivedFallbackCmds.at(-1)[0].type, 'scene.replace');
  } finally {
    if (prevLocal) Object.defineProperty(globalThis, 'localStorage', prevLocal);
    else delete globalThis.localStorage;
    if (prevSession) Object.defineProperty(globalThis, 'sessionStorage', prevSession);
    else delete globalThis.sessionStorage;
  }
});

test('resolveAtlasVocabulary matches real entities, camera presets, fibre-filter presets/selectors, and includes caveats', async () => {
  const catalog = await loadBaseCatalog();
  const base = createBaseSnapshot(catalog);

  const vocab = resolveAtlasVocabulary(
    'show ventral filter, primary visual cortex, optic radiation, posterior view, and unknown endpoints',
    { snapshot: base, catalog },
  );
  assert.ok(vocab.length > 0 && vocab.length <= 16);
  const byId = new Map(vocab.map((entry) => [entry.id, entry]));

  assert.ok(byId.has('region.v1'), 'should match region.v1');
  assert.ok(byId.has('pathway.optic-radiation'), 'should match pathway.optic-radiation');
  assert.match(byId.get('pathway.optic-radiation').caveat, /mirrored/i);
  assert.ok(byId.has('posterior'), 'should match posterior camera preset');
  assert.ok(byId.has('fibre-filter.ventral'), 'should match fibre-filter.ventral');
  assert.ok(byId.has('endpoint.unknown'), 'should match endpoint.unknown selector');

  const swmVocab = resolveAtlasVocabulary('short-range contours swm', { snapshot: base, catalog });
  const swmEntry = swmVocab.find((entry) => entry.id === 'layer.swm');
  assert.ok(swmEntry);
  assert.match(swmEntry.caveat, /zero-mean/i);
});

test('new LLM modules contain zero eval/new Function, zero DOM/Three.js, zero runtime.js/@wllama, and zero web storage', async () => {
  const files = [
    '../src/llm/atlas-grounding.js',
    '../src/llm/scene-projection.js',
    '../src/llm/view-intent.js',
    '../src/llm/assistant-session.js',
    '../src/llm/capabilities.js',
    '../src/llm/abort.js',
    '../src/llm/command-agent.js',
    '../src/llm/atlas-assistant.js',
    '../src/llm/explainer.js',
  ];

  for (const rel of files) {
    const src = await readFile(new URL(rel, import.meta.url), 'utf8');
    const codeOnly = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert.equal(/\beval\s*\(/.test(codeOnly), false, `${rel} must not call eval()`);
    assert.equal(/\bnew\s+Function\b/.test(codeOnly), false, `${rel} must not use new Function`);
    assert.equal(/['"]three['"]|['"]@wllama\/wllama/.test(codeOnly), false, `${rel} must not import three or @wllama/wllama`);
    assert.equal(/\.\/runtime\.js/.test(codeOnly), false, `${rel} must not import ./runtime.js`);
    assert.equal(/\blocalStorage\b|\bsessionStorage\b|\bdocument\b|\bwindow\b/.test(codeOnly), false, `${rel} must not access DOM or web storage`);
  }
});

test('createAtlasCommandAgent sends compact prompt summary and fails fast on exceed_context_size_error', async () => {
  const catalog = await loadBaseCatalog();
  const base = createBaseSnapshot(catalog);

  const capturedPrompts = [];
  let applyCalls = 0;
  const compactLlm = {
    async generateStructured(messages) {
      capturedPrompts.push(messages[0].content);
      return {
        value: {
          intent: { action: 'cutaway', position: 50 },
          explanation: 'Set cutaway to 50.',
        },
        rawText: '{"intent":{"action":"cutaway","position":50},"explanation":"Set cutaway to 50."}',
      };
    },
  };

  const assistant = createAtlasCommandAgent({
    getSnapshot: () => base,
    getCatalog: () => catalog,
    applyCommands: () => {
      applyCalls += 1;
    },
    maxRepairTurns: 1,
  });

  const okRes = await assistant.plan(compactLlm, 'Set cutaway to 50');
  assert.equal(okRes.ok, true);
  assert.equal(applyCalls, 1);
  assert.equal(capturedPrompts.length, 1);
  assert.ok(
    capturedPrompts[0].length < 4000,
    `Expected compact system prompt (< 4000 chars), got ${capturedPrompts[0].length}`,
  );
  assert.equal(
    capturedPrompts[0].includes(JSON.stringify(ASSISTANT_COMMAND_SCHEMA)),
    false,
    'System prompt must not dump raw ASSISTANT_COMMAND_SCHEMA JSON',
  );

  // exceed_context_size_error must fail closed immediately on Turn 1 without wasting a repair retry
  let overflowCalls = 0;
  let overflowApplyCalls = 0;
  const overflowLlm = {
    async generateStructured() {
      overflowCalls += 1;
      const err = new Error(
        'Model returned an error: {code: 400, message: request (3364 tokens) exceeds the available context size (2048 tokens), try increasing it, type: exceed_context_size_error}',
      );
      err.type = 'exceed_context_size_error';
      throw err;
    },
  };
  const overflowAssistant = createAtlasCommandAgent({
    getSnapshot: () => base,
    getCatalog: () => catalog,
    applyCommands: () => {
      overflowApplyCalls += 1;
    },
    maxRepairTurns: 1,
  });

  const overflowRes = await overflowAssistant.plan(overflowLlm, 'Set cutaway to 50');
  assert.equal(overflowRes.ok, false);
  assert.equal(overflowRes.applied, false);
  assert.equal(overflowRes.turnsUsed, 1);
  assert.equal(overflowCalls, 1);
  assert.equal(overflowApplyCalls, 0);
  assert.equal(overflowRes.diagnostics[0].code, 'COMMAND_CONTEXT_OVERFLOW');
});

test('createAtlasCommandAgent cancels stale in-flight plans on clearUndo and context key change', async () => {
  const catalog = await loadBaseCatalog();
  const initialSnapshot = createAtlasExploreSnapshot(catalog);
  const replacementSnapshot = applySceneCommands(
    initialSnapshot,
    [{ type: 'cutaway.set', position: 25 }],
    catalog,
  );
  let activeSnapshot = initialSnapshot;
  let contextKey = 'atlas:global:0';
  let applyCalls = 0;

  let resolveDeferred;
  let notifyStarted;
  const deferredLlm = {
    generateStructured() {
      notifyStarted?.();
      return new Promise((resolve) => {
        resolveDeferred = resolve;
      });
    },
  };

  const assistant = createAtlasCommandAgent({
    getSnapshot: () => activeSnapshot,
    getCatalog: () => catalog,
    getContextKey: () => contextKey,
    isGlobalAtlas: () => contextKey.startsWith('atlas:global'),
    applyCommands: (commands) => {
      applyCalls += 1;
      activeSnapshot = applySceneCommands(activeSnapshot, commands, catalog);
      return true;
    },
    restoreSnapshot: (prev) => {
      activeSnapshot = prev;
      return true;
    },
  });

  // Case 1: clearUndo() mid-plan (simulating Reset / Enter Lesson / Exit Lesson)
  const started1 = new Promise((resolve) => {
    notifyStarted = resolve;
  });
  const pending1 = assistant.plan(deferredLlm, 'Set cutaway to 50');
  await started1;
  activeSnapshot = replacementSnapshot;
  assistant.clearUndo();
  resolveDeferred({
    value: {
      intent: { action: 'cutaway', position: 50 },
      explanation: 'Cutaway set to 50.',
    },
    rawText: '{"intent":{"action":"cutaway","position":50},"explanation":"Cutaway set to 50."}',
  });
  const res1 = await pending1;
  assert.equal(res1.ok, false);
  assert.equal(res1.applied, false);
  assert.equal(res1.stale, true);
  assert.equal(res1.diagnostics[0].code, 'ASSISTANT_CONTEXT_CHANGED');
  assert.equal(applyCalls, 0);
  assert.equal(activeSnapshot.cutaway.position, 25);
  assert.equal(assistant.getUndoDepth(), 0);

  // Case 2: contextKey changes without explicit clearUndo()
  const started2 = new Promise((resolve) => {
    notifyStarted = resolve;
  });
  const pending2 = assistant.plan(deferredLlm, 'Set cutaway to 60');
  await started2;
  contextKey = 'atlas:global:1';
  resolveDeferred({
    value: {
      intent: { action: 'cutaway', position: 60 },
      explanation: 'Cutaway set to 60.',
    },
    rawText: '{"intent":{"action":"cutaway","position":60},"explanation":"Cutaway set to 60."}',
  });
  const res2 = await pending2;
  assert.equal(res2.ok, false);
  assert.equal(res2.applied, false);
  assert.equal(res2.stale, true);
  assert.equal(applyCalls, 0);
  assert.equal(assistant.getUndoDepth(), 0);
});

test('createAtlasCommandAgent propagates false apply/restore outcomes and treats empty batches as unchanged', async () => {
  const catalog = await loadBaseCatalog();
  const base = createAtlasExploreSnapshot(catalog);

  // Host returns false on apply
  const rejectApply = createAtlasCommandAgent({
    getSnapshot: () => base,
    getCatalog: () => catalog,
    applyCommands: () => false,
  });
  const rejectRes = await rejectApply.plan(
    {
      async generateStructured() {
        return {
          value: {
            intent: { action: 'cutaway', position: 50 },
            explanation: 'Cutaway set to 50.',
          },
          rawText: '{"intent":{"action":"cutaway","position":50},"explanation":"Cutaway set to 50."}',
        };
      },
    },
    'Set cutaway to 50',
  );
  assert.equal(rejectRes.ok, false);
  assert.equal(rejectRes.applied, false);
  assert.equal(rejectRes.diagnostics[0].code, 'ASSISTANT_APPLY_FAILED');
  assert.equal(rejectApply.getUndoDepth(), 0);

  // No-change already_satisfied -> ok: true, applied: false, host not called, undoDepth 0
  let emptyApplyCalls = 0;
  const emptyAgent = createAtlasCommandAgent({
    getSnapshot: () => base,
    getCatalog: () => catalog,
    applyCommands: () => {
      emptyApplyCalls += 1;
      return true;
    },
  });
  const emptyRes = await emptyAgent.plan(
    {
      async generateStructured() {
        return {
          value: {
            intent: { action: 'already_satisfied', reason: 'View already matches.' },
            explanation: 'View unchanged.',
          },
          rawText: '{"intent":{"action":"already_satisfied","reason":"View already matches."},"explanation":"View unchanged."}',
        };
      },
    },
    'Do nothing',
  );
  assert.equal(emptyRes.ok, true);
  assert.equal(emptyRes.applied, false);
  assert.equal(emptyRes.noChangeReason, 'already_satisfied');
  assert.equal(emptyApplyCalls, 0);
  assert.equal(emptyAgent.getUndoDepth(), 0);

  // restoreSnapshot returning false keeps Undo entry in same context
  let restoreResult = false;
  const stickyUndo = createAtlasCommandAgent({
    getSnapshot: () => base,
    getCatalog: () => catalog,
    applyCommands: () => true,
    restoreSnapshot: () => restoreResult,
  });
  const okRes = await stickyUndo.plan(
    {
      async generateStructured() {
        return {
          value: {
            intent: { action: 'cutaway', position: 40 },
            explanation: 'Adjusted cutaway.',
          },
          rawText: '{"intent":{"action":"cutaway","position":40},"explanation":"Adjusted cutaway."}',
        };
      },
    },
    'Set cutaway to 40',
  );
  assert.equal(okRes.ok, true);
  assert.equal(okRes.applied, true);
  assert.equal(stickyUndo.getUndoDepth(), 1);

  const failedUndo = await stickyUndo.undoLast();
  assert.equal(failedUndo.ok, false);
  assert.equal(stickyUndo.getUndoDepth(), 1);

  restoreResult = true;
  const succeededUndo = await stickyUndo.undoLast();
  assert.equal(succeededUndo.ok, true);
  assert.equal(stickyUndo.getUndoDepth(), 0);
});

test('validateAtlasAssistantCommands enforces explore turntable, global subparts, and camera bounds while round-tripping atlas storage', async () => {
  const catalog = await loadBaseCatalog();
  const explore = createAtlasExploreSnapshot(catalog);

  // Non-zero turntable in explore mode rejected
  const turntableDiags = validateAtlasAssistantCommands(
    [{ type: 'turntable.set', speedDegPerSec: 5 }],
    { snapshot: explore, catalog, isGlobalAtlas: true },
  );
  assert.equal(turntableDiags[0].code, 'ASSISTANT_TURNTABLE_UNSUPPORTED_IN_EXPLORE');

  // Subparts rejected in global Atlas, allowed in temporary lesson-derived Atlas
  const subpartsCmd = [
    {
      type: 'selection.set',
      selected: 'pathway.anterior',
      emphasized: [],
      subparts: ['anterior.crossing'],
      strength: 1,
    },
  ];
  const globalSubpartsDiags = validateAtlasAssistantCommands(subpartsCmd, {
    snapshot: explore,
    catalog,
    isGlobalAtlas: true,
  });
  assert.equal(globalSubpartsDiags[0].code, 'ASSISTANT_SUBPARTS_UNSUPPORTED_IN_GLOBAL_ATLAS');

  const tempSubpartsDiags = validateAtlasAssistantCommands(subpartsCmd, {
    snapshot: explore,
    catalog,
    isGlobalAtlas: false,
  });
  assert.deepEqual(tempSubpartsDiags, []);

  // Coincident camera and extreme coordinates rejected
  const coincidentDiags = validateAtlasAssistantCommands(
    [
      {
        type: 'camera.set',
        camera: {
          position: [10, 20, 30],
          target: [10, 20, 30],
          transition: { kind: 'instant', durationMs: 0 },
        },
      },
    ],
    { snapshot: explore, catalog, isGlobalAtlas: true },
  );
  assert.equal(coincidentDiags[0].code, 'ASSISTANT_CAMERA_OUT_OF_BOUNDS');

  const hugeDiags = validateAtlasAssistantCommands(
    [
      {
        type: 'camera.set',
        camera: {
          position: [1e90, 0, 0],
          target: [0, 0, 0],
          transition: { kind: 'instant', durationMs: 0 },
        },
      },
    ],
    { snapshot: explore, catalog, isGlobalAtlas: true },
  );
  assert.equal(hugeDiags[0].code, 'ASSISTANT_CAMERA_OUT_OF_BOUNDS');

  // Boundary camera cases matching OrbitControls [30, 900] and ±1e5 headroom
  for (const [position, target] of [
    [[1000000, 0, 0], [999999, 0, 0]],
    [[0, 0, 10], [0, 0, 0]],
    [[0, 0, 1000], [0, 0, 0]],
  ]) {
    const boundaryDiags = validateAtlasAssistantCommands(
      [
        {
          type: 'camera.set',
          camera: {
            position,
            target,
            transition: { kind: 'instant', durationMs: 0 },
          },
        },
      ],
      { snapshot: explore, catalog, isGlobalAtlas: true },
    );
    assert.equal(boundaryDiags[0]?.code, 'ASSISTANT_CAMERA_OUT_OF_BOUNDS');
  }

  // Valid camera inside OrbitControls range passes and round-trips through writeAtlasState
  const validCameraBatch = [
    {
      type: 'camera.set',
      camera: {
        position: [210, 75, -195],
        target: [0, 0, 0],
        transition: { kind: 'instant', durationMs: 0 },
      },
    },
  ];
  assert.deepEqual(
    validateAtlasAssistantCommands(validCameraBatch, { snapshot: explore, catalog, isGlobalAtlas: true }),
    [],
  );

  // Valid global explore batch round-trips cleanly through writeAtlasState/readAtlasState
  const validBatch = [
    { type: 'cutaway.set', position: 45 },
    { type: 'visibility.set', entity: 'region.v1', visible: false },
  ];
  assert.deepEqual(
    validateAtlasAssistantCommands(validBatch, { snapshot: explore, catalog, isGlobalAtlas: true }),
    [],
  );
  const next = applySceneCommands(explore, validBatch, catalog);
  const map = new Map();
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
  assert.equal(writeAtlasState(() => storage, next, catalog), 'saved');
  const restored = readAtlasState(() => storage, catalog);
  assert.equal(restored.status, 'restored');
  assert.equal(restored.snapshot.cutaway.position, 45);
});

test('real runtime.js + CommandAgent preserves truncation repair and type-only exceed_context_size_error fail-fast', async () => {
  const catalog = await loadBaseCatalog();
  const base = createAtlasExploreSnapshot(catalog);

  function createGgufBlob() {
    return new Blob([new Uint8Array([0x47, 0x47, 0x55, 0x46, 0x03, 0x00, 0x00, 0x00])]);
  }

  // Case A: finish_reason === 'length' triggers COMMAND_OUTPUT_TRUNCATED repair turn
  let callIndex = 0;
  class TruncatingMockWllama {
    setCompat() {}
    isModelLoaded() {
      return true;
    }
    async loadModel() {}
    async exit() {}
    async createChatCompletion(opts) {
      callIndex += 1;
      if (callIndex === 1) {
        opts.onData?.({
          choices: [{ delta: { content: '{"commands":[{"type":"cutaway.set"' }, finish_reason: 'length' }],
        });
        return;
      }
      opts.onData?.({
        choices: [
          {
            delta: {
              content: '{"intent":{"action":"cutaway","position":35},"explanation":"Cutaway adjusted."}',
            },
            finish_reason: 'stop',
          },
        ],
      });
    }
  }

  const rtA = createBrowserLlmRuntime({ _WllamaClass: TruncatingMockWllama });
  await rtA.load({ localModelBlobs: [createGgufBlob()], executionMode: 'cpu' });
  const assistantA = createAtlasCommandAgent({
    getSnapshot: () => base,
    getCatalog: () => catalog,
    applyCommands: () => true,
    maxRepairTurns: 1,
  });
  const resA = await assistantA.plan(rtA, 'Set cutaway to 35');
  assert.equal(resA.ok, true);
  assert.equal(resA.applied, true);
  assert.equal(resA.turnsUsed, 2);
  await rtA.unload();

  // Case B: type-only exceed_context_size_error with generic message fails fast in 1 turn
  let overflowCalls = 0;
  class OverflowMockWllama {
    setCompat() {}
    isModelLoaded() {
      return true;
    }
    async loadModel() {}
    async exit() {}
    async createChatCompletion() {
      overflowCalls += 1;
      const err = new Error('Prompt too large for slot');
      err.type = 'exceed_context_size_error';
      throw err;
    }
  }

  const rtB = createBrowserLlmRuntime({ _WllamaClass: OverflowMockWllama });
  await rtB.load({ localModelBlobs: [createGgufBlob()], executionMode: 'cpu' });
  const assistantB = createAtlasCommandAgent({
    getSnapshot: () => base,
    getCatalog: () => catalog,
    applyCommands: () => true,
    maxRepairTurns: 1,
  });
  const resB = await assistantB.plan(rtB, 'Set cutaway to 35');
  assert.equal(resB.ok, false);
  assert.equal(resB.applied, false);
  assert.equal(resB.turnsUsed, 1);
  assert.equal(overflowCalls, 1);
  assert.equal(resB.diagnostics[0].code, 'COMMAND_CONTEXT_OVERFLOW');
  await rtB.unload();
});

test('user camera orbit invalidation cancels pending plans and clears Undo in both global and temporary Atlas modes', async () => {
  const catalog = await loadBaseCatalog();
  for (const isGlobal of [true, false]) {
    let activeSnapshot = createAtlasExploreSnapshot(catalog);
    let rev = 0;
    let applyCalls = 0;
    let resolveDeferred;
    let notifyStarted;
    const llm = {
      generateStructured() {
        notifyStarted?.();
        return new Promise((resolve) => {
          resolveDeferred = resolve;
        });
      },
    };
    const assistant = createAtlasCommandAgent({
      getSnapshot: () => activeSnapshot,
      getCatalog: () => catalog,
      getContextKey: () => `atlas:${isGlobal ? 'global' : 'scene'}:${rev}`,
      isGlobalAtlas: () => isGlobal,
      applyCommands: (commands) => {
        applyCalls += 1;
        activeSnapshot = applySceneCommands(activeSnapshot, commands, catalog);
        return true;
      },
      restoreSnapshot: (prev) => {
        activeSnapshot = prev;
        return true;
      },
    });

    // Orbit before completion cancels pending plan and never pushes old camera into Undo
    const started = new Promise((resolve) => {
      notifyStarted = resolve;
    });
    const pending = assistant.plan(llm, 'Set cutaway to 50');
    await started;
    rev += 1;
    assistant.clearUndo();
    resolveDeferred({
      value: { intent: { action: 'cutaway', position: 50 }, explanation: 'Cutaway 50.' },
      rawText: '{}',
    });
    const stale = await pending;
    assert.equal(stale.applied, false);
    assert.equal(stale.stale, true);
    assert.equal(applyCalls, 0);
    assert.equal(assistant.getUndoDepth(), 0);

    // Orbit after success clears Undo so Undo cannot revert manual orbit
    const applied = await assistant.plan(
      {
        async generateStructured() {
          return {
            value: { intent: { action: 'cutaway', position: 30 }, explanation: 'Cutaway 30.' },
            rawText: '{}',
          };
        },
      },
      'Set cutaway to 30',
    );
    assert.equal(applied.applied, true);
    assert.equal(assistant.getUndoDepth(), 1);
    rev += 1;
    assistant.clearUndo();
    assert.equal(assistant.getUndoDepth(), 0);
  }
});

test('createAtlasCommandAgent forwards recovery-failed apply and restore objects without claiming unchanged', async () => {
  const catalog = await loadBaseCatalog();
  const base = createAtlasExploreSnapshot(catalog);

  const recoveryFailApply = createAtlasCommandAgent({
    getSnapshot: () => base,
    getCatalog: () => catalog,
    applyCommands: () => ({
      applied: false,
      code: 'ASSISTANT_APPLY_RECOVERY_FAILED',
      message: 'Could not confirm complete rollback.',
    }),
  });
  const applyRes = await recoveryFailApply.plan(
    {
      async generateStructured() {
        return {
          value: { intent: { action: 'cutaway', position: 40 }, explanation: 'Cutaway 40.' },
          rawText: '{}',
        };
      },
    },
    'Set cutaway to 40',
  );
  assert.equal(applyRes.ok, false);
  assert.equal(applyRes.applied, false);
  assert.equal(applyRes.diagnostics[0].code, 'ASSISTANT_APPLY_RECOVERY_FAILED');
  assert.equal(/left unchanged/i.test(applyRes.diagnostics[0].message), false);

  const recoveryFailUndo = createAtlasCommandAgent({
    getSnapshot: () => base,
    getCatalog: () => catalog,
    applyCommands: () => true,
    restoreSnapshot: () => ({ ok: false, recoveryFailed: true }),
  });
  await recoveryFailUndo.plan(
    {
      async generateStructured() {
        return {
          value: { intent: { action: 'cutaway', position: 40 }, explanation: 'Cutaway 40.' },
          rawText: '{}',
        };
      },
    },
    'Set cutaway to 40',
  );
  const undoRes = await recoveryFailUndo.undoLast();
  assert.equal(undoRes.ok, false);
  assert.equal(undoRes.recoveryFailed, true);
  assert.equal(recoveryFailUndo.getUndoDepth(), 1);

  // Batch-shaped recovery failure ({ applied: false, code: 'ASSISTANT_APPLY_RECOVERY_FAILED' }) also preserves Undo and allows retry
  let batchUndoAttempt = 0;
  const batchRecoveryUndo = createAtlasCommandAgent({
    getSnapshot: () => base,
    getCatalog: () => catalog,
    applyCommands: () => true,
    restoreSnapshot: () => {
      batchUndoAttempt += 1;
      if (batchUndoAttempt === 1) {
        return {
          applied: false,
          code: 'ASSISTANT_APPLY_RECOVERY_FAILED',
          message: 'Rollback uncertain.',
        };
      }
      return true;
    },
  });
  await batchRecoveryUndo.plan(
    {
      async generateStructured() {
        return {
          value: { intent: { action: 'cutaway', position: 40 }, explanation: 'Cutaway 40.' },
          rawText: '{}',
        };
      },
    },
    'Set cutaway to 40',
  );
  const failedBatchUndo = await batchRecoveryUndo.undoLast();
  assert.equal(failedBatchUndo.ok, false);
  assert.equal(failedBatchUndo.recoveryFailed, true);
  assert.equal(batchRecoveryUndo.getUndoDepth(), 1);

  const retryUndo = await batchRecoveryUndo.undoLast();
  assert.equal(retryUndo.ok, true);
  assert.equal(batchRecoveryUndo.getUndoDepth(), 0);
});

test('resolveAtlasVocabulary maps memory encoding queries to hippocampal/MTL regions without false substring matches', async () => {
  const fullCatalog = await loadProductionCatalog();
  const atlasSnapshot = createAtlasExploreSnapshot(fullCatalog);

  const vocab = resolveAtlasVocabulary('Show me how the brain encodes memory', {
    snapshot: atlasSnapshot,
    catalog: fullCatalog,
  });
  const ids = new Set(vocab.map((entry) => entry.id));

  for (const expectedId of [
    'region.julich-027',
    'region.julich-025',
    'region.julich-026',
    'region.julich-067',
    'region.julich-066',
  ]) {
    assert.ok(ids.has(expectedId), `expected ${expectedId} in memory vocabulary`);
  }
  for (const spuriousId of [
    'region.julich-144',
    'region.julich-138',
    'region.julich-109',
    'region.julich-092',
    'pathway.optic-radiation',
  ]) {
    assert.equal(ids.has(spuriousId), false, `did not expect spurious ${spuriousId} in memory vocabulary`);
  }

  const genSchema = buildAtlasGenerationSchema(vocab, { snapshot: atlasSnapshot, catalog: fullCatalog }, 'Show me how the brain encodes memory');
  const visBranch = genSchema.properties.commands.items.oneOf.find((b) => b.properties?.type?.const === 'visibility.set');
  assert.ok(Array.isArray(visBranch?.properties?.entity?.enum));
  assert.ok(visBranch.properties.entity.enum.includes('region.julich-027'));
  assert.ok(visBranch.properties.entity.enum.includes('layer.cortex'));
  assert.equal(visBranch.properties.entity.enum.includes('region.julich-144'), false);
});

test('expandIsolatedPlanCommands hides unrelated entities, retains cortex + targets, fails closed on empty keep set, and restores on undoLast()', async () => {
  const fullCatalog = await loadProductionCatalog();
  let current = createAtlasExploreSnapshot(fullCatalog);
  const initialCount = current.visibility.entities.length;

  // Empty non-cortex keep set fails closed
  const emptyIso = expandIsolatedPlanCommands(
    { isolate: true, commands: [{ type: 'visibility.set', entity: 'layer.cortex', visible: true }] },
    { snapshot: current, catalog: fullCatalog, isGlobalAtlas: true },
  );
  assert.equal(emptyIso.commands.length, 0);
  assert.equal(emptyIso.diagnostics[0]?.code, 'ASSISTANT_ISOLATE_EMPTY_TARGET');

  // Valid isolate plan through createAtlasCommandAgent + undoLast()
  const assistant = createAtlasCommandAgent({
    getSnapshot: () => current,
    getCatalog: () => fullCatalog,
    isGlobalAtlas: () => true,
    applyCommands: (cmds) => {
      current = applySceneCommands(current, cmds, fullCatalog);
      return true;
    },
    restoreSnapshot: (prev) => {
      current = prev;
      return true;
    },
  });

  const llm = makeMockLlm([
    {
      value: {
        intent: {
          action: 'compound',
          steps: [
            {
              action: 'focus',
              entities: ['region.julich-027', 'region.julich-025'],
              hemisphere: 'both',
              camera: null,
              keepCortex: true,
            },
            { action: 'material', tissueOpacity: 0.12 },
          ],
        },
        explanation: 'Showing CA1 and Entorhinal Cortex.',
      },
      rawText: '{}',
    },
  ]);

  const res = await assistant.plan(llm, 'Show me region.julich-027 and region.julich-025 with transparent cortex');
  assert.equal(res.ok, true);
  assert.equal(res.applied, true);
  assert.deepEqual(
    [...current.visibility.entities].sort(),
    ['layer.cortex', 'region.julich-025', 'region.julich-027'],
  );
  assert.equal(current.material.tissueOpacity, 0.12);

  const undone = await assistant.undoLast();
  assert.equal(undone.ok, true);
  assert.equal(current.visibility.entities.length, initialCount);
});

test('classifyAssistantIntent routes view vs explain requests and unknown command diagnostics truncate echoed types', async () => {
  assert.equal(classifyAssistantIntent('Show me how the brain encodes memory'), 'view');
  assert.equal(classifyAssistantIntent('Hide V1'), 'view');
  assert.equal(classifyAssistantIntent('What am I looking at?'), 'explain');
  assert.equal(classifyAssistantIntent('Are these signals real?'), 'explain');
  assert.equal(classifyAssistantIntent('Explain V1'), 'explain');
  assert.equal(classifyAssistantIntent('Show left optic radiation', { canEditView: false }), 'explain');

  const catalog = await loadBaseCatalog();
  const base = createBaseSnapshot(catalog);
  const longType = `x${'a'.repeat(120)}`;
  const diags = validateAtlasAssistantCommands([{ type: longType }], { snapshot: base, catalog });
  assert.equal(diags.length, 1);
  assert.equal(diags[0].code, 'ASSISTANT_COMMAND_UNKNOWN');
  assert.ok(diags[0].target.length <= 41, `expected bounded echoed type, got len=${diags[0].target.length}`);
});

test('no-op command plans trigger ASSISTANT_PLAN_NO_EFFECT repair and memory prompt deduplicates caveats', async () => {
  const fullCatalog = await loadProductionCatalog();
  let current = createAtlasExploreSnapshot(fullCatalog);
  let applyCalls = 0;

  const assistant = createAtlasCommandAgent({
    getSnapshot: () => current,
    getCatalog: () => fullCatalog,
    isGlobalAtlas: () => true,
    applyCommands: (cmds) => {
      applyCalls += 1;
      current = applySceneCommands(current, cmds, fullCatalog);
      return true;
    },
    maxRepairTurns: 1,
  });

  // 1. Genuine memory repeat returns clean already_satisfied without mutating on the second request
  const memoryIntent = {
    action: 'focus_concept',
    concepts: ['concept.memory'],
    hemisphere: 'both',
    camera: null,
    keepCortex: true,
  };
  const firstMemoryLlm = makeMockLlm([
    {
      value: { intent: memoryIntent, explanation: 'Showing memory regions.' },
      rawText: '{}',
    },
  ]);
  const firstMemoryRes = await assistant.plan(firstMemoryLlm, 'show me how the brain encodes memory');
  assert.equal(firstMemoryRes.ok, true);
  assert.equal(firstMemoryRes.applied, true);
  assert.equal(applyCalls, 1);

  const satisfiedLlm = makeMockLlm([
    {
      value: { intent: memoryIntent, explanation: 'Already showing memory regions.' },
      rawText: '{}',
    },
  ]);
  const satisfiedRes = await assistant.plan(satisfiedLlm, 'show me how the brain encodes memory');
  assert.equal(satisfiedRes.ok, true);
  assert.equal(satisfiedRes.applied, false);
  assert.equal(satisfiedRes.noChangeReason, 'already_satisfied');
  assert.equal(applyCalls, 1);
  assert.equal(satisfiedRes.turnsUsed, 1);

  // Prompt must be compact and include the memory concept caveat only once (not 10x)
  const sysPrompt = satisfiedLlm.calls[0].messages[0].content;
  assert.ok(sysPrompt.length < 3600, `expected compact system prompt (<3600 chars), got ${sysPrompt.length}`);
  const caveatHits = sysPrompt.match(/unmodeled subcortical tracts such as the fornix/g) ?? [];
  assert.equal(caveatHits.length, 1, `expected memory caveat exactly once, got ${caveatHits.length}`);

  // 2. Out-of-grammar camera-home proposal on a memory query is rejected (zero extra apply calls)
  const badCameraLlm = makeMockLlm([
    {
      value: { intent: { action: 'camera', preset: 'home' }, explanation: 'Already home.' },
      rawText: '{}',
    },
    {
      value: { intent: { action: 'camera', preset: 'home' }, explanation: 'Still home.' },
      rawText: '{}',
    },
  ]);
  const badCameraRes = await assistant.plan(badCameraLlm, 'show me how the brain encodes memory');
  assert.equal(badCameraRes.ok, false);
  assert.equal(badCameraRes.applied, false);
  assert.equal(applyCalls, 1);
  assert.equal(badCameraRes.turnsUsed, 2);

  // 3. Unrequested cutaway drift triggers repair and fails closed when repeated
  current = createAtlasExploreSnapshot(fullCatalog);
  const driftLlm = makeMockLlm([
    {
      value: { intent: { action: 'cutaway', position: 40 }, explanation: 'Cutaway 40.' },
      rawText: '{}',
    },
    {
      value: { intent: { action: 'cutaway', position: 40 }, explanation: 'Still cutaway 40.' },
      rawText: '{}',
    },
  ]);
  const driftRes = await assistant.plan(driftLlm, 'show me how the brain encodes memory');
  assert.equal(driftRes.ok, false);
  assert.equal(driftRes.applied, false);
  assert.equal(applyCalls, 1);
  assert.equal(driftRes.turnsUsed, 2);
  assert.equal(driftRes.diagnostics[0]?.code, 'COMMAND_SCHEMA_ERROR');

  // Direct compiler check also enforces ASSISTANT_UNREQUESTED_CUTAWAY_DRIFT
  const directDrift = compileViewIntent(
    { action: 'cutaway', position: 40 },
    {
      snapshot: current,
      catalog: fullCatalog,
      grounding: createAtlasGrounding({ catalog: fullCatalog }),
      isGlobalAtlas: true,
      request: 'show me how the brain encodes memory',
    },
  );
  assert.equal(directDrift.diagnostics[0]?.code, 'ASSISTANT_UNREQUESTED_CUTAWAY_DRIFT');
});

test('generation schema puts commands before isolate, avoids filter bloat, and removes hardcoded memory bias', async () => {
  const fullCatalog = await loadProductionCatalog();
  const atlasSnapshot = createAtlasExploreSnapshot(fullCatalog);

  // 1. commands precedes isolate in required and properties
  const cortexVocab = resolveAtlasVocabulary('Make cortex transparent', {
    snapshot: atlasSnapshot,
    catalog: fullCatalog,
  });
  const cortexSchema = buildAtlasGenerationSchema(
    cortexVocab,
    { snapshot: atlasSnapshot, catalog: fullCatalog },
    'Make cortex transparent',
  );
  assert.deepEqual(cortexSchema.required, ['commands', 'isolate', 'explanation']);
  assert.deepEqual(Object.keys(cortexSchema.properties), ['commands', 'isolate', 'explanation']);
  assert.equal(cortexSchema.properties.commands.minItems, 1);

  const cutawayBranch = cortexSchema.properties.commands.items.oneOf.find(
    (b) => b.properties?.type?.const === 'cutaway.set',
  );
  assert.deepEqual(cutawayBranch?.properties?.position, {
    type: 'integer',
    minimum: 0,
    maximum: 100,
  });
  const playbackBranch = cortexSchema.properties.commands.items.oneOf.find(
    (b) => b.properties?.type?.const === 'playback.set',
  );
  assert.deepEqual(playbackBranch?.properties?.speed, {
    type: 'integer',
    minimum: 15,
    maximum: 160,
  });

  // 2. "Make cortex transparent" does not accidentally drag in fibre-filter.set
  const cortexBranches = cortexSchema.properties.commands.items.oneOf.map(
    (b) => b.properties?.type?.const,
  );
  assert.equal(cortexBranches.includes('fibre-filter.set'), false);
  assert.ok(
    JSON.stringify(cortexSchema).length < 3500,
    `expected compact cortex schema (<3500 chars), got ${JSON.stringify(cortexSchema).length}`,
  );

  // 3. "Show left optic radiation" ranks pathway.optic-radiation first without vision-concept flood
  const orVocab = resolveAtlasVocabulary('Show left optic radiation', {
    snapshot: atlasSnapshot,
    catalog: fullCatalog,
  });
  assert.equal(orVocab[0]?.id, 'pathway.optic-radiation');
  const orIds = new Set(orVocab.map((entry) => entry.id));
  assert.equal(orIds.has('region.fg2'), false);
  assert.equal(orIds.has('region.fg4'), false);

  // 4. layer.swm has no case-duplicate aliases
  const swmVocab = resolveAtlasVocabulary('short-range contours swm', {
    snapshot: atlasSnapshot,
    catalog: fullCatalog,
  });
  const swmEntry = swmVocab.find((entry) => entry.id === 'layer.swm');
  assert.ok(swmEntry);
  const swmAliasesLower = (swmEntry.aliases ?? []).map((a) => a.toLowerCase());
  assert.equal(new Set(swmAliasesLower).size, swmAliasesLower.length);

  // 5. "Set cutaway to 50" prompt is < 3000 chars and has zero hardcoded memory IDs/prose
  const captured = [];
  const assistant = createAtlasCommandAgent({
    getSnapshot: () => atlasSnapshot,
    getCatalog: () => fullCatalog,
    applyCommands: () => true,
  });
  await assistant.plan(
    {
      async generateStructured(messages) {
        captured.push(messages[0].content);
        return {
          value: {
            intent: { action: 'cutaway', position: 50 },
            explanation: 'Set cutaway to 50%.',
          },
          rawText: '{}',
        };
      },
    },
    'Set cutaway to 50',
  );
  assert.equal(captured.length, 1);
  assert.ok(
    captured[0].length < 3000,
    `expected compact cutaway prompt (<3000 chars), got ${captured[0].length}`,
  );
  assert.equal(captured[0].includes('region.julich-027'), false);
  assert.equal(/Isolated CA1/i.test(captured[0]), false);
  assert.equal(/no live memory activity/i.test(captured[0]), false);
  assert.match(captured[0], /- cutaway:/);

  // 6. Focus requests ("Show left optic radiation", "show me how the brain encodes memory") guide focus intent
  for (const [focusQuery, focusEntities] of [
    ['Show left optic radiation', ['pathway.optic-radiation']],
    ['show me how the brain encodes memory', ['region.julich-027']],
  ]) {
    captured.length = 0;
    await assistant.plan(
      {
        async generateStructured(messages) {
          captured.push(messages[0].content);
          return {
            value: {
              intent: {
                action: 'focus',
                entities: focusEntities,
                hemisphere: 'both',
                camera: null,
                keepCortex: true,
              },
              explanation: 'Focused.',
            },
            rawText: '{}',
          };
        },
      },
      focusQuery,
    );
    assert.match(captured[0], /- focus(?:_concept)?:/);
  }
});

test('validator rejects duplicate or empty global hemispheres and no-op hints avoid misleading isolate=true advice', async () => {
  const fullCatalog = await loadProductionCatalog();
  const atlasSnapshot = createAtlasExploreSnapshot(fullCatalog);

  // 1. Duplicate hemispheres.set-global rejected
  const dupDiags = validateAtlasAssistantCommands(
    [
      { type: 'hemispheres.set-global', L: true, R: false },
      { type: 'hemispheres.set-global', L: false, R: true },
    ],
    { snapshot: atlasSnapshot, catalog: fullCatalog },
  );
  assert.ok(dupDiags.some((d) => d.code === 'ASSISTANT_DUPLICATE_GLOBAL_HEMISPHERE'));

  // 2. Empty global hemispheres { L: false, R: false } rejected
  const emptyHemiDiags = validateAtlasAssistantCommands(
    [{ type: 'hemispheres.set-global', L: false, R: false }],
    { snapshot: atlasSnapshot, catalog: fullCatalog },
  );
  assert.ok(emptyHemiDiags.some((d) => d.code === 'ASSISTANT_EMPTY_HEMISPHERES'));

  // 3. No-op material.set hint guides a different tissueOpacity without isolate=true
  const currentOpacity = atlasSnapshot.material.tissueOpacity;
  const matNoOp = expandIsolatedPlanCommands(
    { isolate: false, commands: [{ type: 'material.set', tissueOpacity: currentOpacity }] },
    { snapshot: atlasSnapshot, catalog: fullCatalog },
  );
  assert.equal(matNoOp.diagnostics[0]?.code, 'ASSISTANT_PLAN_NO_EFFECT');
  assert.match(matNoOp.diagnostics[0]?.hint ?? '', /tissueOpacity/);
  assert.match(matNoOp.diagnostics[0]?.hint ?? '', /keep isolate=false/);

  // 4. No-op visibility.set (visible: true on already-visible V1) mentions visible:false
  const visNoOp = expandIsolatedPlanCommands(
    { isolate: false, commands: [{ type: 'visibility.set', entity: 'region.v1', visible: true }] },
    { snapshot: atlasSnapshot, catalog: fullCatalog },
  );
  assert.equal(visNoOp.diagnostics[0]?.code, 'ASSISTANT_PLAN_NO_EFFECT');
  assert.match(visNoOp.diagnostics[0]?.hint ?? '', /visible:false/);

  // 5. Prompt guidance checks: Hide V1 -> hide intent; left OR -> focus + hemisphere; opacity -> material intent
  const assistant = createAtlasCommandAgent({
    getSnapshot: () => atlasSnapshot,
    getCatalog: () => fullCatalog,
    applyCommands: () => true,
  });
  let capturedPrompt = '';
  await assistant.plan(
    {
      async generateStructured(messages) {
        capturedPrompt = messages[0].content;
        return {
          value: {
            intent: { action: 'hide', entities: ['region.v1'] },
            explanation: 'Hid V1.',
          },
          rawText: '{}',
        };
      },
    },
    'Hide V1',
  );
  assert.match(capturedPrompt, /- hide:/);

  await assistant.plan(
    {
      async generateStructured(messages) {
        capturedPrompt = messages[0].content;
        return {
          value: {
            intent: {
              action: 'focus',
              entities: ['pathway.optic-radiation'],
              hemisphere: 'L',
              camera: null,
              keepCortex: true,
            },
            explanation: 'Left optic radiation.',
          },
          rawText: '{}',
        };
      },
    },
    'Show left optic radiation',
  );
  assert.match(capturedPrompt, /pathway\.optic-radiation/);
  assert.match(capturedPrompt, /- focus:/);
  assert.match(capturedPrompt, /- hemisphere:/);

  // 6. Exact single-entity query does not pad unrelated layers; opacity query guides material intent
  const hideV1Vocab = resolveAtlasVocabulary('Hide V1', {
    snapshot: atlasSnapshot,
    catalog: fullCatalog,
  });
  assert.deepEqual(
    hideV1Vocab.map((entry) => entry.id),
    ['region.v1'],
  );

  await assistant.plan(
    {
      async generateStructured(messages) {
        capturedPrompt = messages[0].content;
        return {
          value: {
            intent: { action: 'material', tissueOpacity: 0.04 },
            explanation: 'Made cortex transparent.',
          },
          rawText: '{}',
        };
      },
    },
    'Make cortex transparent',
  );
  assert.match(capturedPrompt, /- material:/);
});

test('face recognition and FFA queries resolve cytoarchitectonic FG4/FG2/LOC-a/STS2 equivalents without vision flood', async () => {
  const fullCatalog = await loadProductionCatalog();
  const atlasSnapshot = createAtlasExploreSnapshot(fullCatalog);

  // 1. Face recognition query ranks face-network regions at top, excludes anterior/LGN/V3d/camera anterior
  const faceVocab = resolveAtlasVocabulary(
    'Show me only the regions responsible for face recognition',
    { snapshot: atlasSnapshot, catalog: fullCatalog },
  );
  const faceIds = faceVocab.map((e) => e.id);
  assert.deepEqual(faceIds.slice(0, 4), ['region.fg4', 'region.fg2', 'region.loa', 'region.sts2']);
  assert.equal(faceIds.includes('pathway.anterior'), false);
  assert.equal(faceIds.includes('region.lgn'), false);
  assert.equal(faceIds.includes('region.v3d'), false);
  assert.equal(faceIds.includes('anterior'), false);

  const fg4 = faceVocab.find((e) => e.id === 'region.fg4');
  const fg2 = faceVocab.find((e) => e.id === 'region.fg2');
  assert.ok(fg4.aliases.slice(0, 3).includes('FFA-2 / mFus-faces'));
  assert.ok(fg2.aliases.slice(0, 3).includes('FFA-1 / pFus-faces'));

  // 2. FFA and fusiform face area return ONLY region.fg4 and region.fg2
  for (const ffaQuery of ['Show the FFA', 'Show the fusiform face area']) {
    const ffaVocab = resolveAtlasVocabulary(ffaQuery, {
      snapshot: atlasSnapshot,
      catalog: fullCatalog,
    });
    assert.deepEqual(
      ffaVocab.map((e) => e.id).sort(),
      ['region.fg2', 'region.fg4'],
      `expected only fg2/fg4 for "${ffaQuery}", got ${JSON.stringify(ffaVocab.map((e) => e.id))}`,
    );
  }

  // 3. Follow-up isolation from already-isolated snapshot (visibleCount = 7) still guides isolate=true; additive guides isolate=false
  const isolatedSnap = {
    ...atlasSnapshot,
    visibility: {
      entities: [
        'layer.cortex',
        'region.julich-027',
        'region.julich-025',
        'region.julich-026',
        'region.julich-067',
        'region.julich-066',
        'tract.ilf',
      ],
    },
  };
  let capturedPrompt = '';
  const assistant = createAtlasCommandAgent({
    getSnapshot: () => isolatedSnap,
    getCatalog: () => fullCatalog,
    applyCommands: () => true,
  });

  await assistant.plan(
    {
      async generateStructured(messages) {
        capturedPrompt = messages[0].content;
        return {
          value: {
            intent: {
              action: 'focus',
              entities: ['region.fg4'],
              hemisphere: 'both',
              camera: null,
              keepCortex: true,
            },
            explanation: 'Showing FG4.',
          },
          rawText: '{}',
        };
      },
    },
    'Show me only the regions responsible for face recognition',
  );
  assert.match(capturedPrompt, /- focus_concept:/);
  assert.match(capturedPrompt, /concept\.face-network/);
  assert.match(capturedPrompt, /FG4 ≈ mFus-faces\/FFA-2/);
  assert.match(capturedPrompt, /FG2 ≈ pFus-faces\/FFA-1/);

  await assistant.plan(
    {
      async generateStructured(messages) {
        capturedPrompt = messages[0].content;
        return {
          value: {
            intent: {
              action: 'add',
              entities: ['region.julich-066'],
              hemisphere: 'keep',
            },
            explanation: 'Added amygdala.',
          },
          rawText: '{}',
        };
      },
    },
    'Also show amygdala',
  );
  assert.match(capturedPrompt, /- add:/);
});

test('C1/C2 closure: polite explain routing without question mark and strict host-side schema validation', async () => {
  for (const q of [
    'Can you explain V1',
    'Could you explain what FG4 does',
    'Please describe the dorsal stream',
    'Would you compare V1 and V2',
  ]) {
    assert.equal(classifyAssistantIntent(q), 'explain', `expected explain for "${q}"`);
    assert.equal(classifyAssistantIntent(`${q}?`), 'explain', `expected explain for "${q}?"`);
  }
  for (const q of [
    'Can you show me the dorsal stream?',
    'Please hide V1',
    "Don't show optic radiation",
    'Stop showing V1',
  ]) {
    assert.equal(classifyAssistantIntent(q), 'view', `expected view for "${q}"`);
  }

  const fullCatalog = await loadProductionCatalog();
  let current = createAtlasExploreSnapshot(fullCatalog);
  let applyCalls = 0;
  const assistant = createAtlasCommandAgent({
    getSnapshot: () => current,
    getCatalog: () => fullCatalog,
    isGlobalAtlas: () => true,
    applyCommands: (cmds) => {
      applyCalls += 1;
      current = applySceneCommands(current, cmds, fullCatalog);
      return true;
    },
    maxRepairTurns: 1,
  });

  // Out-of-grammar valid catalog ID (FG4 for "show V1") rejected before apply, succeeds on repair
  const repaired = await assistant.plan(
    makeMockLlm([
      {
        value: {
          intent: { action: 'focus', entities: ['region.fg4'], hemisphere: 'both', camera: null, keepCortex: true },
          explanation: 'Wrong ID.',
        },
        rawText: '{}',
      },
      {
        value: {
          intent: { action: 'focus', entities: ['region.v1'], hemisphere: 'both', camera: null, keepCortex: true },
          explanation: 'Showing V1.',
        },
        rawText: '{}',
      },
    ]),
    'show V1',
  );
  assert.equal(repaired.ok, true);
  assert.equal(repaired.applied, true);
  assert.equal(repaired.turnsUsed, 2);
  assert.equal(applyCalls, 1);
  assert.deepEqual([...current.visibility.entities].sort(), ['layer.cortex', 'region.v1']);

  // Explicit already_satisfied on "cutaway to 50%" at cutaway=0 rejected with zero apply
  current = createAtlasExploreSnapshot(fullCatalog);
  const badSat = await assistant.plan(
    makeMockLlm([
      {
        value: { intent: { action: 'already_satisfied', reason: 'unchanged' }, explanation: 'No change.' },
        rawText: '{}',
      },
      {
        value: { intent: { action: 'already_satisfied', reason: 'unchanged' }, explanation: 'Still unchanged.' },
        rawText: '{}',
      },
    ]),
    'cutaway to 50%',
  );
  assert.equal(badSat.ok, false);
  assert.equal(badSat.applied, false);
  assert.equal(applyCalls, 1);
});

test('R2 closure: modal polite questions route to explain, curly-apostrophe directives stay view, and compileViewIntent defaults grounding', async () => {
  for (const q of [
    'Can you briefly explain V1',
    'Can you help me understand V1',
    'Could you kindly outline the dorsal stream',
    'Please briefly explain V1',
    'Briefly explain V1',
    'Briefly can you explain V1',
    'Quickly could you describe V1',
    'just just just just explain V1',
  ]) {
    assert.equal(classifyAssistantIntent(q), 'explain', `expected explain for "${q}"`);
    assert.equal(classifyAssistantIntent(`${q}?`), 'explain', `expected explain for "${q}?"`);
  }
  for (const q of [
    'Can you show me the dorsal stream?',
    'Can you just hide V1',
    'Please just hide V1',
    'Don’t show optic radiation',
  ]) {
    assert.equal(classifyAssistantIntent(q), 'view', `expected view for "${q}"`);
  }

  // N5: direct compileViewIntent without explicit grounding defaults to catalog grounding
  const fullCatalog = await loadProductionCatalog();
  const snap = createAtlasExploreSnapshot(fullCatalog);
  const driftRes = compileViewIntent(
    { action: 'cutaway', position: 40 },
    { snapshot: snap, catalog: fullCatalog, isGlobalAtlas: true, request: 'show me how the brain encodes memory' },
  );
  assert.equal(driftRes.diagnostics[0]?.code, 'ASSISTANT_UNREQUESTED_CUTAWAY_DRIFT');
});

test('diagnosticFingerprint normalizes error diagnostics and CommandAgent stopOnStall aborts repeated failures early', async () => {
  const fpA = diagnosticFingerprint([
    { code: 'E2', severity: 'error', path: '/b', message: ' second ' },
    { code: 'W1', severity: 'warning', path: '/ignored', message: 'warn' },
    { code: 'E1', severity: 'error', target: 'region.v1', line: 3, column: 2, measured: 5, limit: 4, message: 'first' },
  ]);
  const fpB = diagnosticFingerprint([
    { code: 'E1', severity: 'error', target: 'region.v1', line: 3, column: 2, measured: 5, limit: 4, message: 'first' },
    { code: 'E2', severity: 'error', path: '/b', message: 'second' },
  ]);
  assert.equal(fpA, fpB);
  assert.equal(fpA.includes('W1'), false);

  let calls = 0;
  const stallingAgent = new CommandAgent({
    name: 'stall-test',
    commandSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['type'],
      properties: { type: { const: 'ok' } },
    },
    maxRepairTurns: 3,
    stopOnStall: true,
    validate: () => [{ code: 'SAME_ERROR', severity: 'error', message: 'still broken' }],
  });
  const res = await stallingAgent.plan(
    {
      async generateStructured() {
        calls += 1;
        return { value: { commands: [{ type: 'ok' }], explanation: 'try' }, rawText: '{}' };
      },
    },
    'do it',
    {},
  );
  assert.equal(res.ok, false);
  assert.equal(res.turnsUsed, 2);
  assert.equal(calls, 2);
});
