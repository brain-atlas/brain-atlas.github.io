/**
 * Local LLM inference session lifecycle: instance creation (with same-origin compat WASM configured),
 * single-slot streaming chat, structured JSON output, abort handling, idle unload,
 * and synchronous context-loss teardown.
 *
 * Pure JS + Web APIs only: zero static imports of Wllama or runtime.js.
 */

import { createAbortError, isAbortError } from './abort.js';
import { formatSafeRuntimeError } from './model-source.js';
import { StreamingThinkingParser } from './thinking-parser.js';
import { preloadWasmAsset } from './urls.js';

export const DEFAULT_IDLE_UNLOAD_MS = 300_000;

export function isCrossOriginIsolatedEnv() {
  if (typeof self !== 'undefined' && typeof self.crossOriginIsolated === 'boolean') {
    return self.crossOriginIsolated;
  }
  return Boolean(globalThis.crossOriginIsolated);
}

export function computeThreadCount() {
  if (!isCrossOriginIsolatedEnv()) return 1;
  const hw =
    typeof navigator !== 'undefined' && Number.isFinite(navigator.hardwareConcurrency)
      ? navigator.hardwareConcurrency
      : 2;
  return Math.max(1, Math.min(4, (hw || 2) - 1));
}

export function mapChatMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error('chat() requires a non-empty messages array.');
  }
  const normalized = [];
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    if (!msg || typeof msg !== 'object') {
      throw new Error(`messages[${i}] must be an object with role and content.`);
    }
    const { role, content } = msg;
    if (role !== 'system' && role !== 'user' && role !== 'assistant') {
      throw new Error(`Unsupported message role at messages[${i}]: "${String(role)}".`);
    }
    if (typeof content !== 'string') {
      throw new Error(`messages[${i}].content must be a string.`);
    }
    normalized.push({ role, content });
  }
  return normalized;
}

export function isContextOverflowRuntimeError(err) {
  if (!err || typeof err !== 'object') {
    return /exceed_context_size_error|exceeds the available context size/i.test(String(err ?? ''));
  }
  return (
    err.type === 'exceed_context_size_error' ||
    err.code === 'CONTEXT_OVERFLOW' ||
    /exceed_context_size_error|exceeds the available context size/i.test(String(err.message ?? ''))
  );
}

function hasLiveInstanceResource(inst) {
  if (!inst || typeof inst !== 'object') return false;
  try {
    if (typeof inst.isModelLoaded === 'function' && inst.isModelLoaded()) {
      return true;
    }
  } catch {
    // Ignore probe errors; fall through to proxy check.
  }
  return Boolean(inst.proxy);
}

export function createInferenceSessionController({
  WllamaClass,
  wasmUrl,
  compatWasmUrl = null,
  logger,
  idleUnloadMs = DEFAULT_IDLE_UNLOAD_MS,
  onProgress,
  checkCapabilities,
  formatSafeRuntimeError: formatErr = formatSafeRuntimeError,
}) {
  let state = 'idle';
  let activeInstance = null;
  let initializingInstance = null;
  let activeModelId = null;
  let requestedExecutionMode = null;
  let resolvedDevice = null;
  let activeWasmVariant = null;
  let loadMs = null;
  let lastError = null;
  let idleTimer = null;
  let loadToken = 0;
  let activeLoadController = null;
  let activeLoadAbort = null;
  const activeChatControllers = new Set();
  const exitedInstances = new WeakSet();

  function emitProgress(event) {
    if (typeof onProgress === 'function') {
      try {
        onProgress(event);
      } catch {
        // Isolate observer exceptions so progress callbacks cannot break teardown or leak workers.
      }
    }
  }

  function clearIdleTimer() {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function resetIdleTimer() {
    clearIdleTimer();
    if (!activeInstance) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      void unload().then(() => {
        if (state === 'idle' && !activeInstance && !initializingInstance) {
          emitProgress({
            phase: 'idle',
            reason: 'idle-timeout',
            progress: 0,
            message: 'Model unloaded after inactivity.',
          });
        }
      });
    }, idleUnloadMs);
    if (typeof idleTimer?.unref === 'function') {
      idleTimer.unref();
    }
  }

  function resetStateToIdle() {
    activeInstance = null;
    initializingInstance = null;
    state = 'idle';
    activeModelId = null;
    requestedExecutionMode = null;
    resolvedDevice = null;
    activeWasmVariant = null;
    loadMs = null;
    lastError = null;
  }

  function disposeInstance(inst, { force = false } = {}) {
    if (!inst) {
      return Promise.resolve();
    }
    if (!force && exitedInstances.has(inst) && !hasLiveInstanceResource(inst)) {
      return Promise.resolve();
    }
    exitedInstances.add(inst);
    try {
      return Promise.resolve(inst.exit?.()).catch(() => {});
    } catch {
      return Promise.resolve();
    }
  }

  function abort() {
    if (activeLoadAbort) {
      activeLoadAbort();
    } else if (activeLoadController && !activeLoadController.signal.aborted) {
      activeLoadController.abort();
    }
    for (const controller of activeChatControllers) {
      if (!controller.signal.aborted) {
        controller.abort();
      }
    }
  }

  function beginTeardown() {
    loadToken += 1;
    abort();
    activeLoadController = null;
    activeLoadAbort = null;
    clearIdleTimer();
    const prevActive = activeInstance;
    const prevInit = initializingInstance;
    resetStateToIdle();
    const exits = [];
    if (prevActive) exits.push(disposeInstance(prevActive));
    if (prevInit && prevInit !== prevActive) exits.push(disposeInstance(prevInit));
    return exits.length > 0 ? Promise.all(exits).then(() => {}) : Promise.resolve();
  }

  async function unload() {
    await beginTeardown();
  }

  function unloadForContextLoss() {
    return beginTeardown();
  }

  function getStatus() {
    return Object.freeze({
      state,
      modelId: activeModelId,
      executionMode: requestedExecutionMode,
      requestedExecutionMode,
      resolvedDevice,
      wasmVariant: activeWasmVariant,
      loadMs,
      lastError,
      crossOriginIsolated: isCrossOriginIsolatedEnv(),
    });
  }

  async function loadWithSource({
    resolvedModelId,
    executionMode,
    contextLength,
    kvCacheQuant = null,
    parallelDownloads = 6,
    downloadConnections = 2,
    signal,
    spec,
    hasLocalBlobs,
    waitForCache,
    prepareBlobs,
  }) {
    // Reserve this load attempt synchronously BEFORE any await.
    const myToken = ++loadToken;
    abort();
    clearIdleTimer();
    const prevActive = activeInstance;
    const prevInit = initializingInstance;
    activeInstance = null;
    initializingInstance = null;

    const prevExits = [];
    if (prevActive) prevExits.push(disposeInstance(prevActive));
    if (prevInit && prevInit !== prevActive) prevExits.push(disposeInstance(prevInit));
    const prevExitPromise =
      prevExits.length > 0 ? Promise.all(prevExits).then(() => {}) : Promise.resolve();

    let explicitAbort = false;
    let internalFailureAbort = false;
    const loadController = new AbortController();
    const thisLoadAbort = () => {
      explicitAbort = true;
      if (!loadController.signal.aborted) {
        loadController.abort();
      }
    };
    activeLoadController = loadController;
    activeLoadAbort = thisLoadAbort;
    const onExternalAbort = () => {
      explicitAbort = true;
      if (!loadController.signal.aborted) {
        loadController.abort();
      }
    };
    signal?.addEventListener('abort', onExternalAbort, { once: true });
    if (signal?.aborted) {
      onExternalAbort();
    }

    const onLoadAbort = () => {
      if (loadToken === myToken && initializingInstance) {
        const inst = initializingInstance;
        initializingInstance = null;
        void disposeInstance(inst);
      }
    };
    loadController.signal.addEventListener('abort', onLoadAbort, { once: true });

    state = 'loading';
    activeModelId = resolvedModelId;
    requestedExecutionMode = executionMode;
    resolvedDevice = null;
    activeWasmVariant = null;
    loadMs = null;
    lastError = null;

    const isCancelled = () => loadToken !== myToken || loadController.signal.aborted;
    const assertNotCancelled = (message = 'Model load was aborted.') => {
      if (isCancelled()) {
        throw createAbortError(message);
      }
    };
    const emitLoadProgress = (event) => {
      if (isCancelled()) return;
      emitProgress(event);
    };
    const onInternalFailureAbort = () => {
      if (!loadController.signal.aborted) {
        internalFailureAbort = true;
        loadController.abort();
      }
    };

    let instance = null;
    let ownedInstance = null;
    const loadStart = performance.now();

    try {
      await prevExitPromise;
      assertNotCancelled();

      if (!hasLocalBlobs && typeof waitForCache === 'function') {
        await waitForCache();
        assertNotCancelled();
      }

      const prereqs = checkCapabilities();
      if (prereqs.hasWasm === false) {
        throw new Error('WebAssembly is not available in this browser.');
      }
      if (prereqs.hasSimd === false) {
        throw new Error('WebAssembly SIMD is required to run local models in this browser.');
      }
      if (prereqs.hasExceptions === false) {
        throw new Error(
          'WebAssembly exception handling is required to run local models in this browser.',
        );
      }

      const isFirefox = Boolean(prereqs.isFirefox);
      const hasCompat = Boolean(compatWasmUrl);
      const willUseCompat = isFirefox
        ? !prereqs.hasRelaxedSimd
        : !prereqs.hasJspi || !prereqs.hasRelaxedSimd;

      if (willUseCompat && !hasCompat) {
        if (!prereqs.hasRelaxedSimd) {
          throw new Error(
            'WebAssembly relaxed SIMD is required when compatibility WASM is disabled; switch to instant mode or enable compatibility WASM.',
          );
        }
        if (executionMode === 'shared-gpu' && !prereqs.hasJspi) {
          throw new Error(
            'WebAssembly JSPI (WebAssembly.Suspending) is required for shared-GPU execution without compat mode; switch execution mode to CPU.',
          );
        }
      }

      if (executionMode === 'shared-gpu') {
        if (!prereqs.hasWebGpu) {
          throw new Error(
            'WebGPU is not available in this browser; switch execution mode to CPU.',
          );
        }
        if (isFirefox && !prereqs.hasJspi) {
          throw new Error(
            'WebAssembly JSPI (WebAssembly.Suspending) is required for shared-GPU execution on Firefox; switch execution mode to CPU.',
          );
        }
        if (typeof prereqs.probeWebGpuAdapter === 'function') {
          const adapterOk = await prereqs.probeWebGpuAdapter();
          assertNotCancelled();
          if (!adapterOk) {
            throw new Error(
              'WebGPU hardware adapter is unavailable in this browser; switch execution mode to CPU.',
            );
          }
        }
      }

      const wasmVariant = willUseCompat && hasCompat ? 'compat' : 'main';
      preloadWasmAsset(wasmVariant === 'compat' ? compatWasmUrl : wasmUrl);

      const nGpuLayers = executionMode === 'shared-gpu' ? 999 : 0;
      const nThreads = computeThreadCount();
      const commonParams = {
        n_ctx: contextLength,
        n_gpu_layers: nGpuLayers,
        n_threads: nThreads,
        n_parallel: 1,
        n_cache_reuse: 256,
        warmup: false,
        ...(kvCacheQuant ? { cache_type_k: kvCacheQuant, cache_type_v: kvCacheQuant } : {}),
      };

      const blobsToLoad = await prepareBlobs({
        loadController,
        isCancelled,
        assertNotCancelled,
        emitLoadProgress,
        onInternalFailureAbort,
      });

      assertNotCancelled();

      instance = new WllamaClass(
        { default: wasmUrl },
        {
          logger,
          suppressNativeLog: true,
          allowOffline: true,
          parallelDownloads,
        },
      );
      // Track immediately so unload() / unloadForContextLoss() / abort() can exit it.
      initializingInstance = instance;
      // Same-origin compat WASM only; never load remote compatibility WASM from any CDN.
      instance.setCompat(compatWasmUrl ? { wasm: compatWasmUrl } : null);

      // Abort before ProxyToWorker creation or WASM fetch if cancelled during blob preparation.
      if (typeof instance.getWorkerResources === 'function') {
        const originalGetWorkerResources = instance.getWorkerResources.bind(instance);
        instance.getWorkerResources = () => {
          if (isCancelled()) {
            throw createAbortError('Model load was aborted.');
          }
          return originalGetWorkerResources();
        };
      }

      if (
        executionMode === 'shared-gpu' &&
        typeof instance.isSupportWebGPU === 'function' &&
        !instance.isSupportWebGPU()
      ) {
        throw new Error(
          'WebGPU is not available in this browser; switch execution mode to CPU.',
        );
      }

      assertNotCancelled();

      // Load verified plain Blob slices directly so no second fetch occurs
      // and OPFS paths are never reopened by name after verification.
      await instance.loadModel(blobsToLoad, commonParams);

      if (isCancelled()) {
        if (initializingInstance === instance) {
          initializingInstance = null;
        }
        await disposeInstance(instance);
        instance = null;
        throw createAbortError('Model load was aborted.');
      }

      // Wllama 4.1.0 enforces CPU-only via n_gpu_layers: 0 (noWebGPU: true), but LoadedContextInfo
      // does not expose whether shared-GPU offload actually succeeded or fell back to CPU.
      const effectiveDevice = executionMode === 'shared-gpu' ? 'unconfirmed' : 'cpu';

      if (initializingInstance === instance) {
        initializingInstance = null;
      }
      activeInstance = instance;
      ownedInstance = instance;
      instance = null;
      resolvedDevice = effectiveDevice;
      activeWasmVariant = wasmVariant;
      loadMs = Math.round(performance.now() - loadStart);
      state = 'ready';
      lastError = null;
      resetIdleTimer();

      const readyLabel = spec ? spec.name : 'Local GGUF';
      const compatSuffix = wasmVariant === 'compat' ? ' (compat WASM)' : '';
      const readyMessage =
        effectiveDevice === 'cpu'
          ? `${readyLabel} ready on CPU${compatSuffix} (${loadMs} ms)`
          : `${readyLabel} ready (shared-GPU requested; backend unconfirmed${compatSuffix}, ${loadMs} ms)`;

      emitLoadProgress({
        phase: 'ready',
        modelId: resolvedModelId,
        executionMode,
        requestedExecutionMode: executionMode,
        resolvedDevice,
        wasmVariant,
        progress: 100,
        loadMs,
        message: readyMessage,
      });

      return getStatus();
    } catch (err) {
      const wasExternallyAborted =
        loadToken !== myToken ||
        explicitAbort ||
        Boolean(signal?.aborted) ||
        (isAbortError(err) && !internalFailureAbort);

      // Abort any sibling shard downloads or pending operations on failure while preserving err.
      if (!loadController.signal.aborted) {
        internalFailureAbort = true;
        loadController.abort();
      }

      if (instance) {
        if (initializingInstance === instance) {
          initializingInstance = null;
        }
        await disposeInstance(instance);
        instance = null;
      }

      if (ownedInstance) {
        if (activeInstance === ownedInstance) {
          activeInstance = null;
          clearIdleTimer();
        }
        await disposeInstance(ownedInstance);
        ownedInstance = null;
      }

      if (wasExternallyAborted) {
        if (loadToken === myToken) {
          resetStateToIdle();
        }
        throw createAbortError('Model load was aborted.');
      }

      const safeMessage = formatErr(err);
      if (loadToken === myToken) {
        activeInstance = null;
        initializingInstance = null;
        state = 'error';
        lastError = safeMessage;
      }
      throw new Error(safeMessage);
    } finally {
      signal?.removeEventListener('abort', onExternalAbort);
      loadController.signal.removeEventListener('abort', onLoadAbort);
      if (activeLoadController === loadController) {
        activeLoadController = null;
      }
      if (activeLoadAbort === thisLoadAbort) {
        activeLoadAbort = null;
      }
    }
  }

  async function* chat(
    messages,
    {
      maxTokens = 512,
      temperature = 0.2,
      topP = 0.9,
      enableThinking = false,
      responseFormat,
      signal,
      onChunk,
    } = {},
  ) {
    if (signal?.aborted) {
      throw createAbortError('Chat generation was aborted.');
    }
    const inst = activeInstance;
    if (!inst || state === 'loading') {
      throw new Error('No local model is currently loaded.');
    }
    if (state === 'generating') {
      throw new Error('A generation is already in progress on the single inference slot.');
    }

    const normalizedMessages = mapChatMessages(messages);
    const controller = new AbortController();
    activeChatControllers.add(controller);
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener('abort', onExternalAbort, { once: true });

    clearIdleTimer();
    state = 'generating';

    const queue = [];
    let wakeConsumer = null;
    let producerDone = false;
    let producerError = null;
    let consumerClosed = false;
    let producerPromise = null;

    function wake() {
      if (wakeConsumer) {
        const fn = wakeConsumer;
        wakeConsumer = null;
        fn();
      }
    }

    const onAbortWake = () => wake();
    controller.signal.addEventListener('abort', onAbortWake, { once: true });

    try {
      const parser = new StreamingThinkingParser();
      const startMs = performance.now();
      let ttftMs;
      let completionTokens = 0;
      let promptTokens;
      let prefillTokPerSec;
      let decodeTokPerSec;
      let finishReason;

      let response_format;
      let grammar;
      if (responseFormat) {
        if (responseFormat.type === 'json_schema') {
          response_format = {
            type: 'json_schema',
            json_schema: {
              name: responseFormat.name ?? 'response',
              schema: responseFormat.schema,
              strict: responseFormat.strict ?? true,
            },
          };
        } else if (responseFormat.type === 'json_object') {
          response_format = { type: 'json_object' };
        } else if (responseFormat.type === 'text') {
          response_format = { type: 'text' };
        } else if (responseFormat.type === 'grammar') {
          grammar = responseFormat.grammar;
        }
      }

      // Use callback streaming overload so we observe and join the producer promise
      // directly before releasing the single inference slot, avoiding unhandled rejections.
      producerPromise = Promise.resolve()
        .then(() =>
          inst.createChatCompletion({
            messages: normalizedMessages,
            stream: true,
            max_tokens: maxTokens,
            temperature,
            top_p: topP,
            abortSignal: controller.signal,
            timings_per_token: true,
            ...(response_format ? { response_format } : {}),
            ...(grammar !== undefined ? { grammar } : {}),
            chat_template_kwargs: {
              enable_thinking: Boolean(enableThinking),
            },
            onData: (chunk) => {
              if (consumerClosed || controller.signal.aborted || activeInstance !== inst) {
                return;
              }
              queue.push(chunk);
              wake();
            },
          }),
        )
        .then(
          () => {
            producerDone = true;
            wake();
          },
          (err) => {
            producerError = err;
            producerDone = true;
            wake();
          },
        );

      while (true) {
        if (controller.signal.aborted || activeInstance !== inst) {
          throw createAbortError('Chat generation was aborted.');
        }

        if (queue.length === 0) {
          if (producerDone) break;
          await new Promise((resolve) => {
            wakeConsumer = resolve;
          });
          continue;
        }

        const chunk = queue.shift();
        if (controller.signal.aborted || activeInstance !== inst) {
          throw createAbortError('Chat generation was aborted.');
        }

        const choice = chunk?.choices?.[0];
        if (typeof choice?.finish_reason === 'string') {
          finishReason = choice.finish_reason;
        }
        const deltaObj = choice?.delta;
        const rawDelta = typeof deltaObj?.content === 'string' ? deltaObj.content : '';
        const rawReasoning =
          typeof deltaObj?.reasoning_content === 'string' ? deltaObj.reasoning_content : '';

        if (rawDelta || rawReasoning) {
          if (ttftMs === undefined) {
            ttftMs = Math.round(performance.now() - startMs);
          }
          completionTokens += 1;
          const parsed = rawDelta ? parser.push(rawDelta) : { visible: '', thinking: '' };
          const combinedThinking = `${rawReasoning}${parsed.thinking}`;
          if (parsed.visible || combinedThinking) {
            const outChunk = {
              delta: parsed.visible,
              ...(combinedThinking ? { thinkingDelta: combinedThinking } : {}),
              done: false,
            };
            if (typeof onChunk === 'function') onChunk(outChunk);
            yield outChunk;
          }
        }

        if (chunk?.usage) {
          if (typeof chunk.usage.prompt_tokens === 'number') {
            promptTokens = chunk.usage.prompt_tokens;
          }
          if (
            typeof chunk.usage.completion_tokens === 'number' &&
            chunk.usage.completion_tokens > 0
          ) {
            completionTokens = chunk.usage.completion_tokens;
          }
        }
        if (chunk?.timings) {
          if (chunk.timings.prompt_n > 0) promptTokens = chunk.timings.prompt_n;
          if (chunk.timings.predicted_n > 0) completionTokens = chunk.timings.predicted_n;
          if (chunk.timings.prompt_per_second > 0) prefillTokPerSec = chunk.timings.prompt_per_second;
          if (chunk.timings.predicted_per_second > 0) decodeTokPerSec = chunk.timings.predicted_per_second;
        }
      }

      if (controller.signal.aborted || signal?.aborted || activeInstance !== inst) {
        throw createAbortError('Chat generation was aborted.');
      }

      if (producerError) {
        throw producerError;
      }

      const tail = parser.flush();
      const totalMs = Math.max(1, Math.round(performance.now() - startMs));
      const finalTtft = ttftMs ?? totalMs;
      const decodeWindowSec = Math.max(0.001, (totalMs - finalTtft) / 1000);
      const computedDecodeTps =
        decodeTokPerSec ??
        (completionTokens > 0 ? completionTokens / Math.max(0.001, decodeWindowSec) : 0);

      const finalChunk = {
        delta: tail.visible,
        ...(tail.thinking ? { thinkingDelta: tail.thinking } : {}),
        done: true,
        metrics: {
          modelId: activeModelId,
          requestedExecutionMode,
          resolvedDevice,
          wasmVariant: activeWasmVariant,
          loadMs,
          ttftMs: finalTtft,
          totalMs,
          promptTokens,
          completionTokens,
          prefillTokPerSec,
          decodeTokPerSec: Number(computedDecodeTps.toFixed(2)),
          ...(finishReason !== undefined ? { finishReason } : {}),
        },
      };
      if (typeof onChunk === 'function') onChunk(finalChunk);
      yield finalChunk;
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) {
        throw createAbortError('Chat generation was aborted.');
      }
      const wrapped = new Error(formatErr(err));
      if (isContextOverflowRuntimeError(err)) {
        wrapped.type = 'exceed_context_size_error';
        wrapped.code = 'CONTEXT_OVERFLOW';
      }
      throw wrapped;
    } finally {
      consumerClosed = true;
      if (!producerDone && !controller.signal.aborted) {
        controller.abort();
      }
      if (producerPromise) {
        await producerPromise;
      }
      signal?.removeEventListener('abort', onExternalAbort);
      controller.signal.removeEventListener('abort', onAbortWake);
      activeChatControllers.delete(controller);
      if (activeInstance === inst && state === 'generating') {
        state = 'ready';
        resetIdleTimer();
      }
    }
  }

  async function generateStructured(
    messages,
    schema,
    {
      schemaName = 'plan',
      strict = true,
      maxTokens = 512,
      temperature = 0,
      enableThinking = false,
      signal,
      onProgress: onStructuredProgress,
    } = {},
  ) {
    const startMs = performance.now();
    let tokens = 0;
    let rawText = '';
    let metrics;
    for await (const chunk of chat(messages, {
      maxTokens,
      temperature,
      enableThinking,
      responseFormat: {
        type: 'json_schema',
        name: schemaName,
        schema,
        strict,
      },
      signal,
    })) {
      if (chunk.delta) {
        rawText += chunk.delta;
        tokens += 1;
        if (typeof onStructuredProgress === 'function') {
          try {
            onStructuredProgress({
              tokens,
              elapsedMs: Math.max(0, Math.round(performance.now() - startMs)),
            });
          } catch {
            // Isolate observer exceptions so progress callbacks cannot abort inference.
          }
        }
      }
      if (chunk.done) metrics = chunk.metrics;
    }

    let value;
    try {
      value = JSON.parse(rawText);
    } catch {
      const truncated = metrics?.finishReason === 'length';
      const err = new Error(
        truncated
          ? 'Structured output was truncated at max tokens before completing valid JSON.'
          : 'Structured output was not valid JSON.',
      );
      if (truncated) {
        err.code = 'OUTPUT_TRUNCATED';
        err.finishReason = 'length';
      }
      if (metrics !== undefined) {
        err.metrics = metrics;
      }
      err.rawText = rawText;
      throw err;
    }

    return { value, rawText, metrics };
  }

  return Object.freeze({
    loadWithSource,
    chat,
    generateStructured,
    abort,
    unload,
    unloadForContextLoss,
    beginTeardown,
    getStatus,
  });
}
