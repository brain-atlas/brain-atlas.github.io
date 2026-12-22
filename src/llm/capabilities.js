/**
 * Pure browser capability probes shared by the opt-in Assistant UI and runtime.
 *
 * Zero DOM/storage/Three/Wllama/runtime imports and zero side effects.
 */

// Minimal WASM module using i8x16.relaxed_swizzle, matching Wllama's relaxed SIMD probe.
export const RELAXED_SIMD_PROBE_BYTES = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15,
  1, 13, 0, 65, 0, 253, 15, 65, 0, 253, 15, 253, 128, 2, 11,
]);

export function isWebGpuAvailable(
  nav = typeof navigator !== 'undefined' ? navigator : undefined,
) {
  return Boolean(nav?.gpu);
}

export function isJspiAvailable(
  wasm = typeof WebAssembly !== 'undefined' ? WebAssembly : undefined,
) {
  return typeof wasm?.Suspending === 'function';
}

export function isRelaxedSimdAvailable(
  wasm = typeof WebAssembly !== 'undefined' ? WebAssembly : undefined,
) {
  try {
    return typeof wasm?.validate === 'function' && wasm.validate(RELAXED_SIMD_PROBE_BYTES);
  } catch {
    return false;
  }
}

export function isSharedGpuAvailable(
  nav = typeof navigator !== 'undefined' ? navigator : undefined,
  wasm = typeof WebAssembly !== 'undefined' ? WebAssembly : undefined,
) {
  return isWebGpuAvailable(nav) && isJspiAvailable(wasm) && isRelaxedSimdAvailable(wasm);
}

export function detectSharedGpuSupport(
  nav = typeof navigator !== 'undefined' ? navigator : undefined,
  wasm = typeof WebAssembly !== 'undefined' ? WebAssembly : undefined,
) {
  const hasWebGpu = isWebGpuAvailable(nav);
  const hasJspi = isJspiAvailable(wasm);
  const hasRelaxedSimd = isRelaxedSimdAvailable(wasm);
  const missing = [];
  if (!hasWebGpu) missing.push('WebGPU');
  if (!hasJspi) missing.push('WebAssembly JSPI');
  if (!hasRelaxedSimd) missing.push('WebAssembly relaxed SIMD');
  return {
    available: hasWebGpu && hasJspi && hasRelaxedSimd,
    missing,
    hasWebGpu,
    hasJspi,
    hasRelaxedSimd,
  };
}
