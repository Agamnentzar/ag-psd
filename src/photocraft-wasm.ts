import type { PsdRenderer } from './render';
import { createWasmRenderer, type WasmRendererOptions } from './photocraft/wasmEngine';

export type { WasmRendererOptions };
export { INTERFACE_VERSION, MAX_WASM_BYTES, MAX_FONT_BYTES } from './photocraft/wasmEngine';

/** Browser-only PhotoCraft WASM adapter. Resources are supplied by the application. */
export function createPhotoCraftRenderer(options: WasmRendererOptions): Promise<PsdRenderer> {
	return createWasmRenderer(options);
}
