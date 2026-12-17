/**
 * Version-matched wasm-bindgen glue loader for the browser adapter.
 *
 * The glue is an ES module (the wasm-bindgen `--target web` output) and is loaded
 * with a dynamic import. Browserify cannot bundle a dynamic import, so bundlers
 * that do not support it must pass an explicitly imported glue module as the
 * optional `glue` option of `createPhotoCraftRenderer` instead. The glue itself
 * is a static asset shipped with the `ag-psd/photocraft-wasm` subentry.
 */
import type { WasmGlue } from './wasmEngine';

/**
 * Relative path to the version-matched glue mirrored to both compiled outputs.
 */
const GLUE_URL = '../wasm/ag-psd-photocraft.js';

let gluePromise: Promise<WasmGlue> | undefined;

/** Load and cache the version-matched glue in environments with native dynamic import. */
export function loadWasmGlue(): Promise<WasmGlue> {
	if (!gluePromise) {
		gluePromise = import(GLUE_URL).then(mod => {
			const glue = mod as unknown as WasmGlue;
			if (!glue || typeof glue.default !== 'function' || typeof glue.Engine !== 'function' || typeof glue.interface_version !== 'function') {
				throw new Error('WASM glue does not provide the required exports');
			}
			return glue;
		});
	}
	return gluePromise;
}
