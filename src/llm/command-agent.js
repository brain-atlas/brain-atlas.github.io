/**
 * Pure, CSP-safe, fail-closed natural-language-to-canonical-command planner
 * and compact diagnostic envelope utilities.
 *
 * Adapted from `browser-llm-wasm@25fd058` (MIT License):
 * - `packages/sdk/src/agents/command-agent.ts`
 * - `packages/sdk/src/diagnostics.ts`
 *
 * Uses `compileSchema` from `../lesson/schema-validator.js` (recursive declarative
 * JSON Schema evaluation with zero `eval`/`new Function`, zero DOM/Three.js, and
 * zero static runtime imports).
 */

import { compileSchema } from '../lesson/schema-validator.js';

function createAbortError(message = 'Command planning was aborted.') {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function isAbortError(err) {
  if (!err || typeof err !== 'object') return false;
  return (
    err.name === 'AbortError' ||
    err.name === 'InferenceAbortedError' ||
    err.name === 'WllamaAbortError'
  );
}

function escapePointer(segment) {
  return String(segment).replaceAll('~', '~0').replaceAll('/', '~1');
}

function schemaErrorsToDiagnostics(errors) {
  if (!Array.isArray(errors) || errors.length === 0) return [];
  return errors.map((error) => {
    let path = error.instancePath || '';
    let message = error.message || 'did not satisfy JSON Schema';
    if (error.keyword === 'additionalProperties' && error.params?.additionalProperty !== undefined) {
      path = `${path}/${escapePointer(error.params.additionalProperty)}`;
      message = `unexpected property '${error.params.additionalProperty}'`;
    } else if (error.keyword === 'required' && error.params?.missingProperty !== undefined) {
      path = `${path}/${escapePointer(error.params.missingProperty)}`;
      message = `missing required property '${error.params.missingProperty}'`;
    }
    return {
      code: 'COMMAND_SCHEMA_ERROR',
      severity: 'error',
      ...(path ? { path } : {}),
      message,
    };
  });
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
 * Never mutates host state directly: emits schema-constrained JSON commands,
 * validates the wrapper and every command via `compileSchema`, runs host
 * validation, runs bounded diagnostic repair up to `maxRepairTurns`, and
 * refuses to return executable commands or call `apply()` when error
 * diagnostics remain or an abort signal is triggered.
 */
export class CommandAgent {
  constructor(config) {
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      throw new TypeError('CommandAgent config must be a plain object.');
    }
    if (typeof config.name !== 'string' || !config.name.trim()) {
      throw new TypeError('CommandAgent config.name must be a non-empty string.');
    }
    if (!config.commandSchema || typeof config.commandSchema !== 'object' || Array.isArray(config.commandSchema)) {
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
    this._validateWrapper = compileSchema(this._wrapperSchema);
  }

  async plan(llm, userRequest, state, options = {}) {
    const signal = options?.signal;
    const autoApply = Boolean(options?.autoApply);
    const onProgress = typeof options?.onProgress === 'function' ? options.onProgress : null;

    const checkAborted = () => {
      if (signal?.aborted) {
        throw createAbortError();
      }
    };

    checkAborted();

    if (!llm || typeof llm.generateStructured !== 'function') {
      throw new TypeError('llm must provide a generateStructured(messages, schema, options) method.');
    }

    const maxRepairTurns = this._config.maxRepairTurns ?? 1;
    const maxTokens = this._config.maxTokens ?? 320;

    const vocab = this._config.resolveVocabulary
      ? await this._config.resolveVocabulary(userRequest, state)
      : [];

    checkAborted();

    const schemaPromptText =
      typeof this._config.schemaPromptSummary === 'string' && this._config.schemaPromptSummary.trim()
        ? this._config.schemaPromptSummary.trim()
        : JSON.stringify(this._config.commandSchema);

    const systemParts = [
      `Planner "${this._config.name}": ${this._config.description ?? ''}`.trim(),
      schemaPromptText,
      'Use only valid vocab IDs and emit minimal commands that satisfy the request.',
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

    const messages = [
      { role: 'system', content: systemParts.filter(Boolean).join('\n\n') },
      { role: 'user', content: String(userRequest ?? '') },
    ];

    const schemaName = `${this._config.name.replace(/[^a-z0-9_]/gi, '_')}_plan`;

    let lastRaw = '';
    let lastExplanation = '';
    let lastDiagnostics = [];
    let lastMetrics;
    let turnsUsed = 0;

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
        if (isAbortError(err) || signal?.aborted) {
          throw createAbortError(err instanceof Error && err.message ? err.message : undefined);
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
        if (turn < maxRepairTurns) {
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
      if (!wrapperValid) {
        const truncated = lastMetrics?.finishReason === 'length';
        const rawErrors = truncated
          ? [createTruncationDiagnostic()]
          : schemaErrorsToDiagnostics(this._validateWrapper.errors);
        const envelope = createDiagnosticEnvelope(rawErrors);
        lastDiagnostics = [...envelope.errors, ...envelope.warnings];
        if (turn < maxRepairTurns) {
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

      const commands = parsed.commands;
      lastExplanation = parsed.explanation;

      const diagnostics = await this._config.validate(commands, state);
      checkAborted();

      let envelope = createDiagnosticEnvelope(diagnostics);
      let finalCommands = commands;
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
          commands: finalCommands,
          explanation: lastExplanation,
          diagnostics: lastDiagnostics,
          turnsUsed,
          rawText: lastRaw,
          ...(lastMetrics !== undefined ? { metrics: lastMetrics } : {}),
        };
      }

      if (turn < maxRepairTurns) {
        messages.push({ role: 'assistant', content: lastRaw });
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
