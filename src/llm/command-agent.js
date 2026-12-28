/**
 * Pure, CSP-safe, fail-closed natural-language-to-canonical-command planner
 * and compact diagnostic envelope utilities.
 *
 * Supports both direct `commandSchema` planning and typed `intentSchema` +
 * `compileIntent` planning.
 *
 * Adapted from `browser-llm-wasm@a0b2015` (MIT License):
 * - `packages/sdk/src/agents/command-agent.ts`
 * - `packages/sdk/src/diagnostics.ts`
 *
 * Uses `compileSchema` from `../lesson/schema-validator.js` (recursive declarative
 * JSON Schema evaluation with zero dynamic code execution, zero DOM/Three.js, and
 * zero static inference-engine imports).
 */

import { escapePointer } from '../shared/utils.js';
import { compileSchema } from '../lesson/schema-validator.js';
import { createAbortError, isAbortError } from './abort.js';

const MAX_ECHOED_SCHEMA_VALUE_CHARS = 40;
const MAX_SCHEMA_DIAGNOSTICS = 12;

function resolveJsonPointer(root, pointer) {
  if (!pointer) return root;
  const parts = pointer.split('/').slice(1);
  let cur = root;
  for (const rawSeg of parts) {
    if (cur === null || typeof cur !== 'object') return undefined;
    const seg = rawSeg.replaceAll('~1', '/').replaceAll('~0', '~');
    if (Array.isArray(cur)) {
      const idx = Number.parseInt(seg, 10);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return undefined;
      cur = cur[idx];
    } else if (Object.hasOwn(cur, seg)) {
      cur = cur[seg];
    } else {
      return undefined;
    }
  }
  return cur;
}

function formatBoundedPrimitive(val) {
  if (typeof val === 'string') {
    const clipped =
      val.length > MAX_ECHOED_SCHEMA_VALUE_CHARS
        ? `${val.slice(0, MAX_ECHOED_SCHEMA_VALUE_CHARS)}…`
        : val;
    return JSON.stringify(clipped);
  }
  if (typeof val === 'number' || typeof val === 'boolean' || val === null) {
    return String(val);
  }
  return null;
}

function schemaErrorsToDiagnostics(errors, rootValue) {
  if (!Array.isArray(errors) || errors.length === 0) return [];
  const diagnostics = [];
  const seen = new Set();
  for (const error of errors) {
    let path = error.instancePath || '';
    let message = error.message || 'did not satisfy JSON Schema';
    if (error.keyword === 'additionalProperties' && error.params?.additionalProperty !== undefined) {
      path = `${path}/${escapePointer(error.params.additionalProperty)}`;
      message = `unexpected property '${error.params.additionalProperty}'`;
    } else if (error.keyword === 'required' && error.params?.missingProperty !== undefined) {
      path = `${path}/${escapePointer(error.params.missingProperty)}`;
      message = `missing required property '${error.params.missingProperty}'`;
    } else if (error.keyword === 'enum' && Array.isArray(error.params?.allowedValues)) {
      const actual = formatBoundedPrimitive(resolveJsonPointer(rootValue, path));
      const preview = error.params.allowedValues
        .slice(0, 8)
        .map((v) => formatBoundedPrimitive(v) ?? String(v))
        .join(', ');
      const more = error.params.allowedValues.length > 8 ? ', …' : '';
      message = `${actual !== null ? `value ${actual} is not allowed; ` : ''}must be one of: ${preview}${more}`;
    } else if (error.keyword === 'const' && error.params && Object.hasOwn(error.params, 'allowedValue')) {
      const actual = formatBoundedPrimitive(resolveJsonPointer(rootValue, path));
      const expected = formatBoundedPrimitive(error.params.allowedValue) ?? String(error.params.allowedValue);
      message = `${actual !== null ? `value ${actual} ` : ''}must equal ${expected}`;
    }
    const dedupeKey = `${path}|${message}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    diagnostics.push({
      code: 'COMMAND_SCHEMA_ERROR',
      severity: 'error',
      ...(path ? { path } : {}),
      message,
    });
    if (diagnostics.length >= MAX_SCHEMA_DIAGNOSTICS) break;
  }
  return diagnostics;
}

function isTruncationError(err, message) {
  if (err && typeof err === 'object') {
    if (err.finishReason === 'length' || err.metrics?.finishReason === 'length') {
      return true;
    }
    if (err.code === 'OUTPUT_TRUNCATED' || err.code === 'COMMAND_OUTPUT_TRUNCATED') {
      return true;
    }
  }
  return /truncat|finish_?reason\s*[:=]\s*['"]?length|max[_ ]?tokens/i.test(message);
}

function createTruncationDiagnostic() {
  return {
    code: 'COMMAND_OUTPUT_TRUNCATED',
    severity: 'error',
    message: 'Output truncated at max tokens before completing valid JSON.',
    hint: 'Emit a shorter, complete JSON plan with fewer commands and a concise explanation.',
  };
}

function isContextOverflowError(err, message) {
  if (
    err &&
    typeof err === 'object' &&
    (err.type === 'exceed_context_size_error' || err.code === 'CONTEXT_OVERFLOW')
  ) {
    return true;
  }
  return /exceed_context_size_error|exceeds the available context size/i.test(message);
}

/**
 * Normalizes a list of diagnostics into a structured summary envelope.
 *
 * @param {readonly object[]} diagnostics
 * @param {{ tool?: string, strictFailed?: boolean, elapsedMs?: number, metrics?: Record<string, unknown>, facts?: Record<string, unknown> }} [meta]
 */
export function createDiagnosticEnvelope(diagnostics, meta = {}) {
  const errors = [];
  const warnings = [];
  const items = Array.isArray(diagnostics) ? diagnostics : [];

  for (const d of items) {
    if (!d || typeof d !== 'object') continue;
    const sev = d.severity ?? 'error';
    if (sev === 'error') errors.push({ ...d, severity: 'error' });
    else if (sev === 'warning') warnings.push({ ...d, severity: 'warning' });
  }

  return {
    ok: errors.length === 0,
    ...(meta?.strictFailed !== undefined ? { strictFailed: meta.strictFailed } : {}),
    ...(meta?.tool ? { tool: meta.tool } : {}),
    summary: {
      errors: errors.length,
      warnings: warnings.length,
      ...(meta?.elapsedMs !== undefined ? { elapsedMs: meta.elapsedMs } : {}),
    },
    errors,
    warnings,
    ...(meta?.metrics ? { metrics: meta.metrics } : {}),
    ...(meta?.facts ? { facts: meta.facts } : {}),
  };
}

/**
 * Stable fingerprint of active error diagnostics used for early stall detection
 * in bounded repair loops.
 *
 * Adapted from `browser-llm-wasm@a0b2015` (`packages/sdk/src/diagnostics.ts`, MIT License).
 * @param {readonly object[]} diagnostics
 * @returns {string}
 */
export function diagnosticFingerprint(diagnostics) {
  const items = Array.isArray(diagnostics) ? diagnostics : [];
  const normalized = items
    .filter((d) => d && typeof d === 'object' && (d.severity ?? 'error') === 'error')
    .map(
      (d) =>
        `${d.code ?? ''}|${d.path ?? ''}|${d.target ?? ''}|${d.page ?? ''}|${d.line ?? ''}|${d.column ?? ''}|${d.measured ?? ''}|${d.limit ?? ''}|${String(d.message ?? '').trim()}`,
    )
    .sort();
  return normalized.join('\n');
}

/**
 * Silent-when-clean compact formatter: returns `{"ok":true}` when clean and
 * concise structured lines when diagnostics exist.
 *
 * @param {ReturnType<typeof createDiagnosticEnvelope>} envelope
 * @returns {string}
 */
export function formatDiagnosticsCompact(envelope) {
  if (
    envelope.ok &&
    !envelope.strictFailed &&
    envelope.warnings.length === 0 &&
    !envelope.metrics &&
    !envelope.facts
  ) {
    return '{"ok":true}';
  }
  if (envelope.ok && !envelope.strictFailed && envelope.warnings.length === 0) {
    return JSON.stringify({
      ok: true,
      ...(envelope.metrics ? { metrics: envelope.metrics } : {}),
      ...(envelope.facts ? { facts: envelope.facts } : {}),
    });
  }

  const lines = [];
  if (envelope.strictFailed) {
    lines.push('[STRICT_ROLLBACK] Transaction rolled back (strict=true); state unchanged.');
  }
  const fmt = (d) => {
    const loc = [
      d.target ? `target=${d.target}` : '',
      d.path ? `path=${d.path}` : '',
      d.page !== undefined ? `page=${d.page}` : '',
      d.line !== undefined ? `line=${d.line}` : '',
      d.column !== undefined ? `col=${d.column}` : '',
      d.measured !== undefined ? `measured=${d.measured}` : '',
      d.limit !== undefined ? `limit=${d.limit}` : '',
    ]
      .filter(Boolean)
      .join(' ');
    const hint = d.hint ? ` | hint: ${d.hint}` : '';
    return `[${(d.severity ?? 'error').toUpperCase()}] ${d.code}${loc ? ` (${loc})` : ''}: ${d.message}${hint}`;
  };

  for (const e of envelope.errors) lines.push(fmt(e));
  for (const w of envelope.warnings) lines.push(fmt(w));
  return lines.join('\n');
}

/**
 * General-purpose, fail-closed natural-language-to-canonical-command planner.
 *
 * Supports two modes:
 * - Direct command mode (`commandSchema`): emits `{ commands, explanation, ... }`.
 * - Typed intent mode (`intentSchema` + `compileIntent`): emits `{ intent, explanation }`,
 *   compiles deterministically to canonical commands, and supports clean
 *   `noChangeReason` (`'already_satisfied'` | `'clarify'`) without calling `apply()`.
 *
 * Never mutates host state directly; runs host validation and bounded repair
 * up to `maxRepairTurns`, refusing to return executable commands or call
 * `apply()` when error diagnostics remain or an abort signal is triggered.
 */
export class CommandAgent {
  constructor(config) {
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      throw new TypeError('CommandAgent config must be a plain object.');
    }
    if (typeof config.name !== 'string' || !config.name.trim()) {
      throw new TypeError('CommandAgent config.name must be a non-empty string.');
    }

    const hasIntentMode = Boolean(config.intentSchema);
    if (hasIntentMode) {
      if (typeof config.intentSchema !== 'object' || Array.isArray(config.intentSchema)) {
        throw new TypeError('CommandAgent config.intentSchema must be a JSON Schema object.');
      }
      if (typeof config.compileIntent !== 'function') {
        throw new TypeError('CommandAgent config.compileIntent must be a function when intentSchema is provided.');
      }
    } else if (
      !config.commandSchema ||
      typeof config.commandSchema !== 'object' ||
      Array.isArray(config.commandSchema)
    ) {
      throw new TypeError('CommandAgent config.commandSchema must be a JSON Schema object.');
    }

    if (typeof config.validate !== 'function') {
      throw new TypeError('CommandAgent config.validate must be a function.');
    }
    if (config.apply !== undefined && typeof config.apply !== 'function') {
      throw new TypeError('CommandAgent config.apply must be a function when provided.');
    }
    if (config.resolveVocabulary !== undefined && typeof config.resolveVocabulary !== 'function') {
      throw new TypeError('CommandAgent config.resolveVocabulary must be a function when provided.');
    }
    if (
      config.maxRepairTurns !== undefined &&
      (!Number.isFinite(config.maxRepairTurns) ||
        !Number.isInteger(config.maxRepairTurns) ||
        config.maxRepairTurns < 0)
    ) {
      throw new RangeError(
        `maxRepairTurns must be a finite non-negative integer (got ${config.maxRepairTurns}).`,
      );
    }
    if (
      config.maxTokens !== undefined &&
      (!Number.isFinite(config.maxTokens) ||
        !Number.isInteger(config.maxTokens) ||
        config.maxTokens < 1)
    ) {
      throw new RangeError(
        `maxTokens must be a positive finite integer (got ${config.maxTokens}).`,
      );
    }

    this._config = config;
    this._intentMode = hasIntentMode;

    if (hasIntentMode) {
      this._wrapperSchema = {
        type: 'object',
        additionalProperties: false,
        required: ['intent', 'explanation'],
        properties: {
          intent: config.intentSchema,
          explanation: {
            type: 'string',
          },
        },
      };
    } else {
      const extraProps =
        config.extraWrapperProperties &&
        typeof config.extraWrapperProperties === 'object' &&
        !Array.isArray(config.extraWrapperProperties)
          ? config.extraWrapperProperties
          : null;
      this._wrapperSchema = {
        type: 'object',
        additionalProperties: false,
        required: ['commands', 'explanation'],
        properties: {
          ...(extraProps ?? {}),
          commands: {
            type: 'array',
            items: config.commandSchema,
          },
          explanation: {
            type: 'string',
          },
        },
      };
    }
    this._validateWrapper = compileSchema(this._wrapperSchema);
  }

  async plan(llm, userRequest, state, options = {}) {
    const signal = options?.signal;
    const autoApply = Boolean(options?.autoApply);
    const onProgress = typeof options?.onProgress === 'function' ? options.onProgress : null;
    const conversationHistory = Array.isArray(options?.conversationHistory)
      ? options.conversationHistory.filter(
        (m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim(),
      )
      : [];

    const checkAborted = () => {
      if (signal?.aborted) {
        throw createAbortError('Command planning was aborted.');
      }
    };

    checkAborted();

    if (!llm || typeof llm.generateStructured !== 'function') {
      throw new TypeError('llm must provide a generateStructured(messages, schema, options) method.');
    }

    const maxRepairTurns = this._config.maxRepairTurns ?? 1;
    const maxTokens =
      Number.isInteger(options?.maxTokens) && options.maxTokens >= 32
        ? options.maxTokens
        : (this._config.maxTokens ?? 320);
    const stopOnStall = Boolean(this._config.stopOnStall);

    const vocab = this._config.resolveVocabulary
      ? await this._config.resolveVocabulary(userRequest, state)
      : [];

    checkAborted();

    let schemaPromptText;
    if (this._intentMode && typeof this._config.formatIntentSummary === 'function') {
      const summary = this._config.formatIntentSummary(vocab, state, userRequest);
      schemaPromptText =
        typeof summary === 'string' && summary.trim()
          ? summary.trim()
          : JSON.stringify(this._config.intentSchema);
    } else if (
      typeof this._config.schemaPromptSummary === 'string' &&
      this._config.schemaPromptSummary.trim()
    ) {
      schemaPromptText = this._config.schemaPromptSummary.trim();
    } else {
      schemaPromptText = JSON.stringify(
        this._intentMode ? this._config.intentSchema : this._config.commandSchema,
      );
    }

    const systemParts = [
      `Planner "${this._config.name}": ${this._config.description ?? ''}`.trim(),
      schemaPromptText,
      this._intentMode
        ? 'Use only valid vocab IDs and emit the single minimal intent that satisfies the request.'
        : 'Use only valid vocab IDs and emit minimal commands that satisfy the request.',
    ];
    if (typeof this._config.systemInstructions === 'string' && this._config.systemInstructions.trim()) {
      systemParts.push(this._config.systemInstructions.trim());
    }
    if (typeof this._config.buildStateSummary === 'function') {
      const stateSummary = this._config.buildStateSummary(state, userRequest);
      if (typeof stateSummary === 'string' && stateSummary.trim()) {
        systemParts.push(stateSummary.trim());
      }
    }
    if (Array.isArray(vocab) && vocab.length > 0) {
      systemParts.push(
        [
          '## Relevant Valid Vocabulary',
          ...vocab.map((v) => {
            const aliases = Array.isArray(v.aliases) ? v.aliases.slice(0, 3) : [];
            const alias = aliases.length > 0 ? ` (aliases: ${aliases.join(', ')})` : '';
            const caveat = v.caveat ? ` [caveat: ${v.caveat}]` : '';
            return `- ${v.id}${v.label ? `: ${v.label}` : ''}${alias}${caveat}`;
          }),
        ].join('\n'),
      );
    }

    const generationSchema =
      typeof this._config.buildGenerationSchema === 'function'
        ? (this._config.buildGenerationSchema(vocab, state, userRequest) ?? this._wrapperSchema)
        : this._wrapperSchema;
    const validateGenerationSchema =
      generationSchema === this._wrapperSchema
        ? this._validateWrapper
        : compileSchema(generationSchema);

    const messages = [
      { role: 'system', content: systemParts.filter(Boolean).join('\n\n') },
      ...conversationHistory.map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: String(userRequest ?? '') },
    ];

    const schemaName = `${this._config.name.replace(/[^a-z0-9_]/gi, '_')}_plan`;

    let lastRaw = '';
    let lastExplanation = '';
    let lastDiagnostics = [];
    let lastErrorFingerprint = null;
    let lastMetrics;
    let turnsUsed = 0;

    const recordErrorFingerprint = (diags) => {
      const fp = diagnosticFingerprint(diags);
      const stalled = Boolean(stopOnStall && fp && lastErrorFingerprint === fp);
      lastErrorFingerprint = fp || null;
      return stalled;
    };

    const failClosed = () => ({
      ok: false,
      applied: false,
      commands: [],
      explanation: lastExplanation,
      diagnostics: lastDiagnostics,
      turnsUsed,
      rawText: lastRaw,
      ...(lastMetrics !== undefined ? { metrics: lastMetrics } : {}),
    });

    const canRetry = (turn) =>
      turn < maxRepairTurns &&
      (typeof this._config.shouldContinue !== 'function' || this._config.shouldContinue(state));

    for (let turn = 0; turn <= maxRepairTurns; turn += 1) {
      checkAborted();
      turnsUsed = turn + 1;

      let parsed;
      try {
        const res = await llm.generateStructured(messages, generationSchema, {
          schemaName,
          strict: true,
          maxTokens,
          temperature: 0,
          enableThinking: false,
          signal,
          ...(onProgress
            ? {
              onProgress: (progress) => {
                onProgress({ turn: turn + 1, ...progress });
              },
            }
            : {}),
        });
        parsed = res?.value;
        lastRaw = typeof res?.rawText === 'string' ? res.rawText : '';
        if (res?.metrics !== undefined) {
          lastMetrics = res.metrics;
        }
      } catch (err) {
        if (isAbortError(err, signal)) {
          throw createAbortError(
            err instanceof Error && err.message ? err.message : 'Command planning was aborted.',
          );
        }
        if (err && typeof err === 'object') {
          if (err.metrics !== undefined) lastMetrics = err.metrics;
          if (typeof err.rawText === 'string') lastRaw = err.rawText;
        }
        const msg = err instanceof Error ? err.message : String(err);
        if (isContextOverflowError(err, msg)) {
          lastDiagnostics = [
            {
              code: 'COMMAND_CONTEXT_OVERFLOW',
              severity: 'error',
              message: msg,
            },
          ];
          return failClosed();
        }
        const truncated = isTruncationError(err, msg);
        lastDiagnostics = [
          truncated
            ? createTruncationDiagnostic()
            : {
              code: 'COMMAND_JSON_PARSE_ERROR',
              severity: 'error',
              message: msg,
            },
        ];
        if (recordErrorFingerprint(lastDiagnostics)) {
          return failClosed();
        }
        if (canRetry(turn)) {
          messages.push({
            role: 'user',
            content: truncated
              ? 'Your previous output was truncated at max tokens before completing valid JSON. Return a shorter, complete schema-conforming JSON plan.'
              : `Your previous output could not be parsed as valid schema-conforming JSON (${msg}). Try again and return only valid JSON.`,
          });
          continue;
        }
        return failClosed();
      }

      checkAborted();

      const wrapperValid = this._validateWrapper(parsed);
      const generationValid =
        wrapperValid &&
        (validateGenerationSchema === this._validateWrapper || validateGenerationSchema(parsed));
      if (!wrapperValid || !generationValid) {
        const truncated = lastMetrics?.finishReason === 'length';
        const schemaErrors = !wrapperValid
          ? this._validateWrapper.errors
          : validateGenerationSchema.errors;
        const rawErrors = truncated
          ? [createTruncationDiagnostic()]
          : schemaErrorsToDiagnostics(schemaErrors, parsed);
        const envelope = createDiagnosticEnvelope(rawErrors);
        lastDiagnostics = [...envelope.errors, ...envelope.warnings];
        if (recordErrorFingerprint(lastDiagnostics)) {
          return failClosed();
        }
        if (canRetry(turn)) {
          if (lastRaw) messages.push({ role: 'assistant', content: lastRaw });
          messages.push({
            role: 'user',
            content: truncated
              ? [
                'Your previous output was truncated at max tokens before completing valid JSON. Return a shorter, complete schema-conforming JSON plan:',
                formatDiagnosticsCompact(envelope),
              ].join('\n\n')
              : [
                'Your output did not satisfy the required JSON Schema. Fix every error below and return a valid JSON plan:',
                formatDiagnosticsCompact(envelope),
              ].join('\n\n'),
          });
          continue;
        }
        return failClosed();
      }

      lastExplanation = parsed.explanation;

      let envelope;
      let finalCommands = [];
      let noChangeReason = null;

      if (this._intentMode) {
        const compiled = await this._config.compileIntent(
          parsed.intent,
          state,
          userRequest,
          parsed.explanation,
        );
        checkAborted();

        const compileDiags = Array.isArray(compiled?.diagnostics) ? compiled.diagnostics : [];
        envelope = createDiagnosticEnvelope(compileDiags);
        finalCommands = Array.isArray(compiled?.commands) ? compiled.commands : [];
        noChangeReason = compiled?.noChangeReason ?? null;

        if (envelope.ok && finalCommands.length === 0 && noChangeReason) {
          const intentReason =
            typeof parsed.intent?.reason === 'string' ? parsed.intent.reason.trim() : '';
          const mergedExplanation = lastExplanation.trim()
            ? intentReason && !lastExplanation.includes(intentReason) && !/clarif|which|could you|specify/i.test(lastExplanation)
              ? `${lastExplanation.trim()} ${intentReason}`
              : lastExplanation.trim()
            : intentReason;
          return {
            ok: true,
            applied: false,
            noChangeReason,
            intent: parsed.intent,
            ...(intentReason ? { intentReason } : {}),
            commands: [],
            explanation: mergedExplanation,
            diagnostics: [...envelope.errors, ...envelope.warnings],
            turnsUsed,
            rawText: lastRaw,
            ...(lastMetrics !== undefined ? { metrics: lastMetrics } : {}),
          };
        }

        if (envelope.ok) {
          const hostDiags = await this._config.validate(finalCommands, state);
          checkAborted();
          const hostEnv = createDiagnosticEnvelope(hostDiags);
          envelope = createDiagnosticEnvelope([
            ...envelope.errors,
            ...envelope.warnings,
            ...hostEnv.errors,
            ...hostEnv.warnings,
          ]);
        }
      } else {
        const commands = parsed.commands;
        const diagnostics = await this._config.validate(commands, state);
        checkAborted();

        envelope = createDiagnosticEnvelope(diagnostics);
        finalCommands = commands;
        if (envelope.ok && typeof this._config.transformPlan === 'function') {
          const transformed = await this._config.transformPlan(parsed, state);
          checkAborted();
          if (transformed && typeof transformed === 'object') {
            if (Array.isArray(transformed.diagnostics) && transformed.diagnostics.length > 0) {
              const txEnvelope = createDiagnosticEnvelope(transformed.diagnostics);
              envelope = createDiagnosticEnvelope([
                ...envelope.errors,
                ...envelope.warnings,
                ...txEnvelope.errors,
                ...txEnvelope.warnings,
              ]);
            }
            if (Array.isArray(transformed.commands)) {
              finalCommands = transformed.commands;
            }
          }
        }
      }

      lastDiagnostics = [...envelope.errors, ...envelope.warnings];

      if (envelope.ok) {
        let applied = false;
        if (finalCommands.length > 0 && autoApply && this._config.apply) {
          checkAborted();
          const applyResult = await this._config.apply(finalCommands, state);
          if (
            applyResult === false ||
            (applyResult && typeof applyResult === 'object' && applyResult.applied === false)
          ) {
            const applyDiagnostics =
              applyResult &&
              typeof applyResult === 'object' &&
              Array.isArray(applyResult.diagnostics) &&
              applyResult.diagnostics.length > 0
                ? applyResult.diagnostics
                : [
                  {
                    code:
                      (applyResult && typeof applyResult === 'object' && applyResult.code) ||
                      'COMMAND_APPLY_REJECTED',
                    severity: 'error',
                    message:
                      (applyResult && typeof applyResult === 'object' && applyResult.message) ||
                      'Host rejected the command batch; view was left unchanged.',
                  },
                ];
            return {
              ok: false,
              applied: false,
              ...(applyResult && typeof applyResult === 'object' && applyResult.stale
                ? { stale: true }
                : {}),
              commands: [],
              explanation: lastExplanation,
              diagnostics: [...lastDiagnostics, ...applyDiagnostics],
              turnsUsed,
              rawText: lastRaw,
              ...(lastMetrics !== undefined ? { metrics: lastMetrics } : {}),
            };
          }
          applied = true;
        }
        return {
          ok: true,
          applied,
          ...(noChangeReason ? { noChangeReason } : {}),
          ...(this._intentMode ? { intent: parsed.intent } : {}),
          commands: finalCommands,
          explanation: lastExplanation,
          diagnostics: lastDiagnostics,
          turnsUsed,
          rawText: lastRaw,
          ...(lastMetrics !== undefined ? { metrics: lastMetrics } : {}),
        };
      }

      if (recordErrorFingerprint(lastDiagnostics)) {
        return failClosed();
      }

      if (canRetry(turn)) {
        if (lastRaw) messages.push({ role: 'assistant', content: lastRaw });
        messages.push({
          role: 'user',
          content: [
            'Validation rejected your command plan. Fix every error below and emit a corrected JSON plan using only valid IDs and schema fields:',
            formatDiagnosticsCompact(envelope),
          ].join('\n\n'),
        });
      }
    }

    return failClosed();
  }
}
