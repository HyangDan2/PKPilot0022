/**
 * GEISLI Engine v2.0 — CP0 CAD kernel host (OpenCascade WebAssembly).
 *
 * One place that knows how the kernel is loaded. The same module is used by the
 * browser worker (Vite resolves the `?url` asset) and by the Node test runner
 * (the test passes an absolute file path instead).
 */
import initOpenCascade from 'replicad-opencascadejs';

/** The OpenCascade instance surface, derived from the kernel's own typings. */
export type OcctApi = Awaited<ReturnType<typeof initOpenCascade>>;

export interface OcctLoadOptions {
  /** Absolute or bundler-resolved URL of `replicad_single.wasm`. */
  wasmUrl: string;
}

/**
 * Boots the kernel. `locateFile` is mandatory: without it Emscripten resolves
 * the WASM against the JS chunk URL, which breaks under a GitHub Pages subpath
 * and inside a module worker.
 */
export async function loadOcct(options: OcctLoadOptions): Promise<OcctApi> {
  if (!options.wasmUrl) throw new Error('loadOcct: wasmUrl is required');
  return initOpenCascade({ locateFile: (path: string) => (path.endsWith('.wasm') ? options.wasmUrl : path) });
}
