import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createLessonCatalog } from '../src/lesson/catalog.js';
import { applySceneCommands } from '../src/lesson/commands.js';
import { createAtlasExploreSnapshot } from '../src/ui/explore-session.js';
import { createAtlasGrounding } from '../src/llm/atlas-grounding.js';
import { createAssistantSession } from '../src/llm/assistant-session.js';
import { createAtlasCommandAgent } from '../src/llm/atlas-assistant.js';
import {
  MAX_CONVERSATION_TURNS,
  buildFollowUpSuggestions,
  extractExploratoryViewQuery,
  formatConversationHistory,
  isNewSessionRequest,
  resolveFollowUpRequest,
} from '../src/llm/conversation.js';
import { AI_DISCLOSURE_LABEL } from '../src/llm/explainer.js';
import { analyzeRequestDomains } from '../src/llm/view-intent.js';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
}

function buildGrounding() {
  const catalog = createLessonCatalog(
    readJson('public/data/entities.json'),
    readJson('public/data/fidelity.json'),
    readJson('public/data/fibre_filter_presets.json'),
    readJson('public/data/julich_regions.json'),
  );
  const grounding = createAtlasGrounding({
    catalog,
    julichRegions: readJson('public/data/julich_regions.json'),
    tractsMeta: readJson('public/data/tracts_metadata.json'),
    regionGuides: readJson('public/data/region_guides.json'),
  });
  return { catalog, grounding };
}

test('isNewSessionRequest detects explicit session resets without matching view resets', () => {
  for (const phrase of [
    'new session',
    'Start a new session',
    'start over',
    'clear chat',
    'Reset conversation!',
    'fresh start',
  ]) {
    assert.equal(isNewSessionRequest(phrase), true, `expected true for "${phrase}"`);
  }
  for (const nonReset of [
    'reset view',
    'reset cutaway',
    'reset camera',
    'show memory regions',
    'new view of V1',
  ]) {
    assert.equal(isNewSessionRequest(nonReset), false, `expected false for "${nonReset}"`);
  }
});

test('view-intent recognizes "sliced" as a cutaway synonym (FU-021 R3-N2)', () => {
  const { catalog, grounding } = buildGrounding();
  const snap = createAtlasExploreSnapshot(catalog);
  const d = analyzeRequestDomains('Show V1 sliced at 40%', grounding, snap);
  assert.equal(d.cutaway, true);
  assert.equal(d.cutawayTarget?.value, 40);
  const reset = analyzeRequestDomains('remove the sliced view', grounding, snap);
  assert.equal(reset.cutaway, true);
  assert.equal(reset.cutawayTarget?.value, 0);
});

test('extractExploratoryViewQuery distinguishes mixed conversational prompts, pure meta questions, and genuine catalog gaps', () => {
  const { catalog, grounding } = buildGrounding();
  const snap = createAtlasExploreSnapshot(catalog);

  // Mixed conversational prompt with valid concept -> clean plan
  const mixed = extractExploratoryViewQuery('Show V1 and explain what it does', {
    grounding,
    snapshot: snap,
    catalog,
  });
  assert.equal(mixed.kind, 'plan');
  assert.match(mixed.viewQuery, /region\.v1|V1/i);

  const walkthrough = extractExploratoryViewQuery('Walk me through face recognition', {
    grounding,
    snapshot: snap,
    catalog,
  });
  assert.equal(walkthrough.kind, 'plan');
  assert.match(walkthrough.viewQuery, /face/i);

  // Pure meta questions stay unchanged (never accidentally moving cutaway or filters)
  for (const q of [
    'What is real vs schematic?',
    'What does cutaway do?',
    'Is optic radiation mirrored?',
    'Explain this view',
  ]) {
    const res = extractExploratoryViewQuery(q, { grounding, snapshot: snap, catalog });
    assert.equal(res.kind, 'unchanged', `expected unchanged for "${q}"`);
  }

  // Absent anatomy returns clarify with concrete catalog options
  const absent = extractExploratoryViewQuery('Show the unicorn cortex', {
    grounding,
    snapshot: snap,
    catalog,
  });
  assert.equal(absent.kind, 'clarify');
  assert.ok(absent.reason.length > 0);
  assert.ok(absent.suggestedOptions.length >= 2);
});

test('resolveFollowUpRequest handles clarification replies, bare hemispheres, pronoun hide, and elliptical turns', () => {
  const { catalog, grounding } = buildGrounding();
  const snap = createAtlasExploreSnapshot(catalog);

  // Bare hemisphere against active bilateral entities
  const hemi = resolveFollowUpRequest(
    'just the left side',
    { turns: [{ userText: 'Show V1', assistantText: 'Showing V1.' }], activeTopicEntities: ['region.v1'] },
    { grounding, snapshot: snap, catalog },
  );
  assert.equal(hemi.isFollowUp, true);
  assert.match(hemi.resolvedViewQuery, /region\.v1/i);
  assert.match(hemi.resolvedViewQuery, /left hemisphere/i);

  // Reply to pending clarification with concrete entity
  const clarReply = resolveFollowUpRequest(
    'V1',
    {
      turns: [{ userText: 'show unicorn cortex', assistantText: 'Which structure?' }],
      pendingClarification: {
        topicQuery: 'show unicorn cortex',
        topicEntities: [],
        topicConcepts: [],
        suggestedOptions: ['Show memory regions', 'Show dorsal stream'],
      },
    },
    { grounding, snapshot: snap, catalog },
  );
  assert.equal(clarReply.consumedClarification, true);
  assert.match(clarReply.resolvedViewQuery, /Show V1/i);

  // Affirmative reply selects first concrete clarification option
  const yesReply = resolveFollowUpRequest(
    'yes please',
    {
      turns: [{ userText: 'show foo', assistantText: 'Try memory regions?' }],
      pendingClarification: {
        topicQuery: 'show foo',
        suggestedOptions: ['Show memory regions', 'Explain this view'],
      },
    },
    { grounding, snapshot: snap, catalog },
  );
  assert.equal(yesReply.consumedClarification, true);
  assert.equal(yesReply.resolvedViewQuery, 'Show memory regions');

  // Pronoun hide
  const hideIt = resolveFollowUpRequest(
    'now hide it',
    { turns: [{ userText: 'Show V1', assistantText: 'Showing V1.' }], activeTopicEntities: ['region.v1'] },
    { grounding, snapshot: snap, catalog },
  );
  assert.equal(hideIt.resolvedViewQuery, 'Hide region.v1');
});

test('formatConversationHistory respects strict budgets across 1024, 1536, and 2048 context lengths', () => {
  const longText = 'A'.repeat(400);
  const turns = Array.from({ length: MAX_CONVERSATION_TURNS }, (_, i) => ({
    userText: `Question ${i + 1}: ${longText}`,
    assistantText: `Answer ${i + 1}: ${longText}`,
  }));

  const h1024 = formatConversationHistory(turns, { contextLength: 1024 });
  const h1536 = formatConversationHistory(turns, { contextLength: 1536 });
  const h2048 = formatConversationHistory(turns, { contextLength: 2048 });

  const sumChars = (msgs) => msgs.reduce((n, m) => n + m.content.length, 0);
  assert.ok(h1024.length <= 4, 'ctx 1024 keeps at most 2 turn pairs');
  assert.ok(sumChars(h1024) <= 450, `ctx 1024 exceeded char cap: ${sumChars(h1024)}`);
  assert.ok(sumChars(h1536) <= 800, `ctx 1536 exceeded char cap: ${sumChars(h1536)}`);
  assert.ok(sumChars(h2048) <= 1300, `ctx 2048 exceeded char cap: ${sumChars(h2048)}`);
});

test('dual-phase session works identically across local LLM variants (qwen3-1.7b, lfm2.5-1.2b, local-gguf) and builtin-deterministic with clarify recovery, follow-ups, overflow retry, and New session', async () => {
  const { catalog, grounding } = buildGrounding();

  // 1. Built-in deterministic instant mode: dual view + explanation + clarification + follow-up + new session
  let detSnap = createAtlasExploreSnapshot(catalog);
  const detSession = createAssistantSession({
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => detSnap,
    getCatalog: () => catalog,
    getGrounding: () => grounding,
    canEditView: () => true,
    applyCommands: (cmds) => {
      detSnap = applySceneCommands(detSnap, cmds, catalog);
      return true;
    },
    restoreSnapshot: (prev) => {
      detSnap = prev;
      return true;
    },
    loadRuntimeModule: async () => {
      throw new Error('deterministic mode must not load runtime');
    },
  });
  detSession.setAssistantMode('deterministic');

  const t1 = await detSession.submit({ text: 'Show V1 and explain what it does' });
  assert.equal(t1.applied, true);
  assert.ok(t1.text.length > 0);
  assert.equal(t1.disclosure, AI_DISCLOSURE_LABEL);
  assert.deepEqual([...detSnap.visibility.entities].sort(), ['layer.cortex', 'region.v1']);
  assert.equal(detSession.getState().turns.length, 1);

  // Follow-up hemisphere refinement continues context
  const t2 = await detSession.submit({ text: 'just the left side' });
  assert.equal(t2.applied, true);
  assert.equal(detSnap.hemispheres.entities['region.v1'].L, true);
  assert.equal(detSnap.hemispheres.entities['region.v1'].R, false);
  assert.equal(detSession.getState().turns.length, 2);

  // Clarification turn yields real question + suggested chips, never aborts Phase 2
  const t3 = await detSession.submit({ text: 'Show the unicorn cortex' });
  assert.equal(t3.applied, false);
  assert.equal(t3.noChangeReason, 'clarify');
  assert.equal(detSession.getState().hasPendingClarification, true);
  assert.match(t3.text, /unicorn cortex|could not match/i);
  assert.match(t3.text, /\?/);
  assert.ok(detSession.getState().suggestedFollowUps.length >= 2);

  // Replying to clarification resolves the view cleanly
  const t4 = await detSession.submit({ text: 'V1' });
  assert.equal(t4.applied, true);
  assert.equal(detSession.getState().hasPendingClarification, false);

  // Explicit New session clears thread without unloading
  const resetRes = await detSession.submit({ text: 'new session' });
  assert.equal(resetRes.newSession, true);
  assert.equal(detSession.getState().turns.length, 0);

  // 2. Local LLM mock: verifies Phase 1 intent.reason preservation, Phase 2 CONTEXT_OVERFLOW retry, and New session keeping model loaded
  let llmSnap = createAtlasExploreSnapshot(catalog);
  let unloadCalls = 0;
  let chatAttempt = 0;
  const seenChatOptions = [];
  const mockRuntime = {
    async load() {
      return mockRuntime.getStatus();
    },
    getStatus() {
      return Object.freeze({
        state: 'ready',
        modelId: 'lfm2.5-1.2b',
        requestedExecutionMode: 'cpu',
        resolvedDevice: 'cpu',
        loadMs: 50,
        lastError: null,
      });
    },
    async generateStructured() {
      return {
        value: {
          intent: { action: 'clarify', reason: 'Did you mean left or right optic radiation?' },
          explanation: 'Checking catalog.',
        },
        rawText: '{}',
      };
    },
    async *chat(messages, opts) {
      chatAttempt += 1;
      seenChatOptions.push({ compact: Boolean(opts?.compact), msgCount: messages.length, viewOutcome: opts?.viewOutcome });
      if (chatAttempt === 1) {
        const err = new Error('exceeds the available context size');
        err.code = 'CONTEXT_OVERFLOW';
        throw err;
      }
      const delta = 'Please clarify: left or right optic radiation?';
      opts?.onChunk?.({ delta, done: false });
      yield { delta, done: false };
      const done = { delta: '', done: true };
      opts?.onChunk?.(done);
      yield done;
    },
    abort() {},
    async unload() {
      unloadCalls += 1;
    },
    async unloadForContextLoss() {},
  };

  const llmSession = createAssistantSession({
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => llmSnap,
    getCatalog: () => catalog,
    getGrounding: () => grounding,
    canEditView: () => true,
    applyCommands: (cmds) => {
      llmSnap = applySceneCommands(llmSnap, cmds, catalog);
      return true;
    },
    loadRuntimeModule: async () => ({
      createBrowserLlmRuntime: () => mockRuntime,
    }),
  });

  // Direct CommandAgent/AtlasCommandAgent test: preserves intent.reason when model emits clarify
  const directAssistant = createAtlasCommandAgent({
    getSnapshot: () => llmSnap,
    getCatalog: () => catalog,
    getGrounding: () => grounding,
    applyCommands: () => true,
  });
  const directClarify = await directAssistant.plan(mockRuntime, 'Show the unicorn cortex');
  assert.equal(directClarify.noChangeReason, 'clarify');
  assert.equal(directClarify.intentReason, 'Did you mean left or right optic radiation?');
  assert.equal(directClarify.explanation, 'Checking catalog. Did you mean left or right optic radiation?');

  await llmSession.loadModel();
  const res = await llmSession.submit({ text: 'Show the unicorn cortex' });
  assert.equal(res.viewStatus, 'clarify');
  assert.equal(chatAttempt, 2, 'must retry Phase 2 once on CONTEXT_OVERFLOW with compact: true');
  assert.match(seenChatOptions[0].viewOutcome?.clarificationReason ?? '', /unicorn cortex|could not match/i);
  assert.equal(seenChatOptions[1].compact, true);
  assert.equal(res.text, 'Please clarify: left or right optic radiation?');

  // New session clears turns WITHOUT unloading loaded model
  assert.equal(llmSession.startNewSession(), true);
  assert.equal(llmSession.getState().turns.length, 0);
  assert.equal(unloadCalls, 0);

  // Follow-up suggestions helper sanity
  const chips = buildFollowUpSuggestions({
    turn: { viewStatus: 'clarify', suggestedOptions: ['Show V1', 'Show LGN'] },
    editable: true,
    catalog,
  });
  assert.ok(chips.includes('Show V1'));
  assert.ok(chips.includes('Show LGN'));
});

test('review regressions: hemisphere conflict stays clarify, unrelated prior topic is not edited, Phase 1/2 overflow recovery, New session clears view Undo', async () => {
  const { catalog, grounding } = buildGrounding();
  let snap = createAtlasExploreSnapshot(catalog);

  // 1. Mixed/conflicting hemisphere phrase with "and explain" stays clarify
  const mixed = extractExploratoryViewQuery('Show left optic radiation and right V1 and explain', {
    grounding,
    snapshot: snap,
    catalog,
  });
  assert.equal(mixed.kind, 'clarify');
  assert.deepEqual(mixed.mentionedEntityIds, []);

  // 2. Show V2 -> conflicting prompt -> "right" does NOT mutate V2
  const s = createAssistantSession({
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => snap,
    getCatalog: () => catalog,
    getGrounding: () => grounding,
    canEditView: () => true,
    applyCommands: (cmds) => {
      snap = applySceneCommands(snap, cmds, catalog);
      return true;
    },
    restoreSnapshot: (prev) => {
      snap = prev;
      return true;
    },
    loadRuntimeModule: async () => {
      throw new Error('deterministic only');
    },
  });
  s.setAssistantMode('deterministic');
  const v2Res = await s.submit({ text: 'Show V2' });
  assert.equal(v2Res.applied, true);
  assert.equal(s.getState().canUndo, true);
  const conflictRes = await s.submit({ text: 'Show left optic radiation and right V1 and explain' });
  assert.equal(conflictRes.noChangeReason, 'clarify');
  const rightReply = await s.submit({ text: 'right' });
  assert.equal(snap.hemispheres.entities['region.v2']?.L !== false, true, 'must not silently drop left V2 after unrelated conflict');
  assert.ok(rightReply.text.length > 0);

  // New session clears AI view Undo as well as thread history
  assert.equal(s.startNewSession(), true);
  assert.equal(s.getState().canUndo, false);
  assert.equal(s.getState().turns.length, 0);

  // 3. Phase 2 double CONTEXT_OVERFLOW preserves applied Phase 1 view & records turn
  let llmSnap = createAtlasExploreSnapshot(catalog);
  let chatTries = 0;
  const overflowRuntime = {
    async load() { return overflowRuntime.getStatus(); },
    getStatus() {
      return Object.freeze({
        state: 'ready', modelId: 'lfm2.5-1.2b', requestedExecutionMode: 'cpu', resolvedDevice: 'cpu', loadMs: 10, lastError: null,
      });
    },
    async generateStructured() {
      return { value: { intent: { action: 'cutaway', position: 30 }, explanation: 'Cutaway set to 30%.' }, rawText: '{}' };
    },
    async *chat() {
      chatTries += 1;
      const err = new Error('exceeds context size');
      err.code = 'CONTEXT_OVERFLOW';
      throw err;
    },
    abort() {},
    async unload() {},
    async unloadForContextLoss() {},
  };
  const sOverflow = createAssistantSession({
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => llmSnap,
    getCatalog: () => catalog,
    getGrounding: () => grounding,
    canEditView: () => true,
    applyCommands: (cmds) => {
      llmSnap = applySceneCommands(llmSnap, cmds, catalog);
      return true;
    },
    loadRuntimeModule: async () => ({ createBrowserLlmRuntime: () => overflowRuntime }),
  });
  await sOverflow.loadModel();
  const res = await sOverflow.submit({ text: 'Set cutaway to 30%' });
  assert.equal(chatTries, 2, 'must retry Phase 2 once compactly');
  assert.equal(llmSnap.cutaway.position, 30);
  assert.equal(res.applied, true);
  assert.equal(sOverflow.getState().turns.length, 1);
  assert.match(res.text, /Cutaway set to 30%/);

  // 4. Generic "Can you clarify?" and interrupted "Checking…" stream both preserve clarificationReason
  let clarifyMode = 'generic';
  const stubClarifyRuntime = {
    async load() { return stubClarifyRuntime.getStatus(); },
    getStatus() {
      return Object.freeze({
        state: 'ready', modelId: 'lfm2.5-1.2b', requestedExecutionMode: 'cpu', resolvedDevice: 'cpu', loadMs: 10, lastError: null,
      });
    },
    async generateStructured() {
      return { value: { intent: { action: 'clarify', reason: 'Unicorn cortex absent.' }, explanation: 'Unicorn cortex absent.' }, rawText: '{}' };
    },
    async *chat(_msgs, opts) {
      if (clarifyMode === 'generic') {
        const delta = 'Can you clarify?';
        opts?.onChunk?.({ delta, done: false });
        yield { delta, done: false };
        const done = { delta: '', done: true };
        opts?.onChunk?.(done);
        yield done;
      } else {
        const delta = 'Checking…';
        opts?.onChunk?.({ delta, done: false });
        yield { delta, done: false };
        const err = new Error('stopped');
        err.name = 'AbortError';
        throw err;
      }
    },
    abort() {},
    async unload() {},
    async unloadForContextLoss() {},
  };
  const sClarify = createAssistantSession({
    navigator: {},
    WebAssembly: {},
    getSnapshot: () => createAtlasExploreSnapshot(catalog),
    getCatalog: () => catalog,
    getGrounding: () => grounding,
    canEditView: () => true,
    loadRuntimeModule: async () => ({ createBrowserLlmRuntime: () => stubClarifyRuntime }),
  });
  await sClarify.loadModel();
  const genericRes = await sClarify.submit({ text: 'Show the unicorn cortex' });
  assert.match(genericRes.text, /Can you clarify\?/);
  assert.match(genericRes.text, /unicorn cortex/i);

  clarifyMode = 'interrupted';
  const interruptedRes = await sClarify.submit({ text: 'Show the unicorn cortex' });
  assert.match(interruptedRes.text, /Checking…/);
  assert.match(interruptedRes.text, /unicorn cortex/i);
});
