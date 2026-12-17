/* tslint:disable */
/* eslint-disable */

export class Engine {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Mark this instance unusable (called by JS after a WebAssembly trap).
     */
    disable(): void;
    has_font(family: string): boolean;
    constructor();
    /**
     * Register one font file; returns the family names it provides.
     */
    register_font(bytes: Uint8Array | number[]): string;
    /**
     * Import, composite with the CPU renderer and encode PNG.
     */
    render_png(bytes: Uint8Array | number[]): Uint8Array;
    /**
     * Import + text cache bounds (JSON), no pixels.
     */
    text_bounds(bytes: Uint8Array | number[]): string;
    version(): number;
}

export function interface_version(): number;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_engine_free: (a: number, b: number) => void;
    readonly engine_disable: (a: number) => void;
    readonly engine_has_font: (a: number, b: number, c: number) => number;
    readonly engine_new: () => number;
    readonly engine_register_font: (a: number, b: number, c: number) => [number, number];
    readonly engine_render_png: (a: number, b: number, c: number) => [number, number, number, number];
    readonly engine_text_bounds: (a: number, b: number, c: number) => [number, number, number, number];
    readonly engine_version: (a: number) => number;
    readonly interface_version: () => number;
    readonly __wbindgen_export: (a: number) => void;
    readonly __wbindgen_export2: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_export3: (a: number, b: number) => number;
    readonly __wbindgen_export4: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_export5: (a: number, b: number, c: number) => void;
    readonly __wbindgen_export6: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
