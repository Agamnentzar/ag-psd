import type { Bounds } from './helpers';
import type { Layer, Psd, ReadOptions } from './psd';
import { NODE_COST, PsdReader, consumeMemory } from './psdReader';

/** Stable error codes for the rendering API (see RFC section 6). */
export type RenderErrorCode =
	| 'NO_RENDERER' | 'INVALID_TARGET' | 'INVALID_OPTIONS' | 'INVALID_LAYER_BOUNDS'
	| 'EMPTY_RENDER' | 'RENDER_LIMIT' | 'RENDER_EXTENT_UNCERTAIN'
	| 'UNSUPPORTED_GEOMETRY' | 'PSD_WRITE_FAILED'
	| 'CLI_NOT_FOUND' | 'CLI_FAILED' | 'TEMP_IO_FAILED' | 'INVALID_OUTPUT'
	| 'WASM_INIT_FAILED' | 'FONT_REGISTRATION_FAILED' | 'WASM_EXECUTION_FAILED'
	| 'CANVAS_UNAVAILABLE' | 'PIXEL_PROCESSING_FAILED';

export class RenderError extends Error {
	readonly code: RenderErrorCode;
	readonly diagnostics?: Readonly<Record<string, unknown>>;

	constructor(code: RenderErrorCode, message: string, cause?: unknown, diagnostics?: Readonly<Record<string, unknown>>) {
		super(message);
		if (cause !== undefined) (this as any).cause = cause;
		this.name = 'RenderError';
		this.code = code;
		this.diagnostics = diagnostics;
	}
}

export interface RenderWarning {
	code: 'UNTRACKED_TEXT_BITMAP';
	layer: Layer;
	message: string;
}

export interface RenderOptions {
	/** Document-coordinate rectangle or the literal `'layer'` (current layer bounds). */
	bounds?: Bounds | 'layer';
	/** Intersect the output window with the document canvas (layers/groups only). */
	clipDocument?: boolean;
	/** Output scale, default 1. Must be finite and positive. */
	scale?: number;
	/** Only `'png'` is supported in the first version. */
	format?: 'png';
	/** Receives one warning per affected layer per request. */
	onWarning?: (warning: RenderWarning) => void;
}

export interface NormalizedRenderOptions {
	bounds: Bounds | 'layer' | undefined;
	clipDocument: boolean;
	scale: number;
	format: 'png';
	onWarning?: (warning: RenderWarning) => void;
}

export interface RenderChanges {
	/** Layers whose text differs from the baseline taken at read time. */
	changedTextLayers: readonly Layer[];
	/** Text layers with no baseline (tracking off, new or cloned layers). */
	untrackedTextLayers: readonly Layer[];
}

export interface RenderRequest {
	/** The current, complete document. Read-only view: engines must fix required state before awaiting. */
	readonly psd: Psd;
	/** The current target layer or group; absent for a whole-document render. Read-only view. */
	readonly layer?: Layer;
	readonly changes: RenderChanges;
	readonly options: NormalizedRenderOptions;
}

export interface PsdRenderer {
	render(target: Psd | Layer, options?: RenderOptions): Promise<Uint8Array>;
}

export interface RenderableLayer extends Layer {
	render(options?: RenderOptions): Promise<Uint8Array>;
	children?: RenderableLayer[];
}

export interface RenderablePsd extends Psd {
	render(options?: RenderOptions): Promise<Uint8Array>;
	children?: RenderableLayer[];
}

export type RenderCallback = (request: RenderRequest) => Promise<Uint8Array>;

export interface ReadRenderOptions extends ReadOptions {
	/** Record writable text data at read time for change tracking (default: false). */
	trackChanges?: boolean;
}

interface DocumentRecord {
	psd: Psd;
	/** Baseline per layer identity, only when trackChanges was enabled. */
	baselines?: Map<Layer, unknown>;
	/** Whether the read result had any layers at read time. */
	hadLayersOnRead: boolean;
}

const layerDocuments = new WeakMap<Layer, DocumentRecord>();
const documentRecords = new WeakMap<Psd, DocumentRecord>();
let defaultRenderer: PsdRenderer | undefined;

/** Sets (or clears with `undefined`) the default renderer of this module instance. */
export function setRenderer(renderer: PsdRenderer | undefined): void {
	if (renderer !== undefined && (typeof renderer !== 'object' || typeof renderer.render !== 'function')) {
		throw new RenderError('INVALID_OPTIONS', 'Invalid renderer: expected an object with a render method');
	}
	defaultRenderer = renderer;
}

export function getDefaultRenderer(): PsdRenderer | undefined {
	return defaultRenderer;
}

/** Internal query used by PhotoCraft adapters; intentionally not exported from the package entry. */
export function getHadLayersOnRead(psd: Psd): boolean | undefined {
	return documentRecords.get(psd)?.hadLayersOnRead;
}

function defineRenderMethod(target: object, getRequest: () => { psd: Psd; layer?: Layer; }) {
	Object.defineProperty(target, 'render', {
		value(options?: RenderOptions): Promise<Uint8Array> {
			// Capture the default instance at call time; changing it must not affect in-flight requests.
			const renderer = defaultRenderer;
			if (!renderer) return Promise.reject(new RenderError('NO_RENDERER', 'No default renderer configured; call setRenderer() first'));
			const { psd, layer } = getRequest();
			return renderer.render(layer ?? psd, options);
		},
		configurable: false,
		enumerable: false,
		writable: false,
	});
}

/** Called by the public readPsd only, after the internal reader has fully finished. */
export function bindReadResult(psd: Psd, reader: PsdReader, options: ReadRenderOptions | undefined): RenderablePsd {
	const record: DocumentRecord = { psd, hadLayersOnRead: !!(psd.children && psd.children.length) };
	documentRecords.set(psd, record);

	const seen = new Set<Layer>();
	let cycle = false;
	const bind = (layer: Layer) => {
		if (seen.has(layer)) { cycle = true; return; }
		seen.add(layer);
		layerDocuments.set(layer, record);
		defineRenderMethod(layer, () => ({ psd, layer }));
		for (const child of layer.children ?? []) bind(child);
	};
	for (const layer of psd.children ?? []) bind(layer);
	if (cycle) throw new RenderError('INVALID_TARGET', 'Cyclic layer tree in read result');

	defineRenderMethod(psd, () => ({ psd }));

	if (options?.trackChanges) {
		// Charge snapshots against the reader's original memory budget, like other parsed structures.
		let nodes = 0;
		const count = (value: unknown): void => {
			nodes++;
			if (Array.isArray(value)) {
				for (const item of value) count(item);
			} else if (value && typeof value === 'object') {
				for (const key of Object.keys(value)) { nodes++; count((value as any)[key]); }
			}
		};
		const baselines = new Map<Layer, unknown>();
		for (const layer of seen) {
			if (!layer.text) continue;
			const snapshot = snapshotText(layer.text);
			count(snapshot);
			baselines.set(layer, snapshot);
		}
		if (nodes) consumeMemory(reader, nodes * NODE_COST);
		record.baselines = baselines;
	}

	return psd as RenderablePsd;
}

/** Deep value copy of writable Layer.text data; textPath is read-only and excluded. */
function snapshotText(text: any): any {
	if (Array.isArray(text)) return text.map(snapshotText);
	if (text instanceof Uint8Array || text instanceof Uint8ClampedArray || text instanceof Uint16Array || text instanceof Float32Array) {
		return text.slice();
	}
	if (!text || typeof text !== 'object') return text;
	const out: any = {};
	for (const key of Object.keys(text)) {
		if (key === 'textPath') continue;
		out[key] = snapshotText(text[key]);
	}
	return out;
}

/** Order-sensitive for arrays, key-order-insensitive for objects; undefined == missing. */
function valueEquals(a: any, b: any): boolean {
	if (a === b) return true;
	if (Array.isArray(a) || Array.isArray(b)) {
		if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
		for (let i = 0; i < a.length; i++) if (!valueEquals(a[i], b[i])) return false;
		return true;
	}
	if (a instanceof Uint8Array || a instanceof Uint8ClampedArray || a instanceof Uint16Array || a instanceof Float32Array ||
		b instanceof Uint8Array || b instanceof Uint8ClampedArray || b instanceof Uint16Array || b instanceof Float32Array) {
		if (!(a && b && typeof a.length === 'number' && typeof b.length === 'number') || a.length !== b.length) return false;
		for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
		return true;
	}
	if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return a === b || (a == null && b == null);
	const ka = Object.keys(a).filter(k => a[k] !== undefined);
	const kb = Object.keys(b).filter(k => b[k] !== undefined);
	if (ka.length !== kb.length) return false;
	for (const key of ka) {
		if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
		if (!valueEquals(a[key], b[key])) return false;
	}
	return true;
}

function normalizeOptions(options: RenderOptions | undefined): NormalizedRenderOptions {
	if (options === undefined) options = {};
	if (!options || typeof options !== 'object') throw new RenderError('INVALID_OPTIONS', 'Render options must be an object');
	const { bounds, clipDocument, scale, format, onWarning } = options;
	if (clipDocument !== undefined && typeof clipDocument !== 'boolean') throw new RenderError('INVALID_OPTIONS', 'clipDocument must be a boolean');
	if (scale !== undefined && !(typeof scale === 'number' && Number.isFinite(scale) && scale > 0)) {
		throw new RenderError('INVALID_OPTIONS', 'scale must be a finite positive number');
	}
	if (format !== undefined && format !== 'png') throw new RenderError('INVALID_OPTIONS', `Unsupported render format: ${String(format)}`);
	if (onWarning !== undefined && typeof onWarning !== 'function') throw new RenderError('INVALID_OPTIONS', 'onWarning must be a function');
	if (bounds !== undefined && bounds !== 'layer') {
		if (!bounds || typeof bounds !== 'object') throw new RenderError('INVALID_OPTIONS', 'bounds must be a rectangle or "layer"');
		for (const key of ['left', 'top', 'right', 'bottom'] as const) {
			const value = (bounds as any)[key];
			if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
				throw new RenderError('INVALID_OPTIONS', `bounds.${key} must be a safe integer`);
			}
		}
		if (!(bounds.right > bounds.left && bounds.bottom > bounds.top)) {
			throw new RenderError('INVALID_OPTIONS', 'bounds must have positive width and height');
		}
	}
	return {
		bounds: bounds === 'layer' ? 'layer' : bounds ? { ...bounds } : undefined,
		clipDocument: clipDocument ?? false,
		scale: scale ?? 1,
		format: 'png',
		onWarning,
	};
}

const pathOf = (names: readonly string[]) => names.length ? names.join(' / ') : '(document)';

interface TargetInfo {
	psd: Psd;
	layer?: Layer;
	path: string;
	record?: DocumentRecord;
}

/** Resolve a target without guessing by name/index/id; only identity in the current tree counts. */
function resolveTarget(target: Psd | Layer): TargetInfo {
	if (!target || typeof target !== 'object') throw new RenderError('INVALID_TARGET', 'Render target must be a document or layer object');
	if (typeof (target as Psd).width === 'number' && typeof (target as Psd).height === 'number') {
		const psd = target as Psd;
		if (!Number.isSafeInteger(psd.width) || !Number.isSafeInteger(psd.height) || psd.width <= 0 || psd.height <= 0) {
			throw new RenderError('INVALID_OPTIONS', 'Invalid document size');
		}
		return { psd, path: '(document)', record: documentRecords.get(psd) };
	}
	const layer = target as Layer;
	const record = layerDocuments.get(layer);
	if (!record) throw new RenderError('INVALID_TARGET', 'Layer has no associated document; only layers from readPsd can be rendered individually');

	let occurrences = 0;
	let path = '';
	const seen = new Set<Layer>();
	let cycle = false;
	const walk = (layers: readonly Layer[] | undefined, names: string[]) => {
		for (const child of layers ?? []) {
			if (seen.has(child)) { cycle = true; continue; }
			seen.add(child);
			const here = [...names, child.name ?? '(unnamed)'];
			if (child === layer) { occurrences++; path = pathOf(here); }
			walk(child.children, here);
		}
	};
	walk(record.psd.children, []);
	if (cycle) throw new RenderError('INVALID_TARGET', `Cyclic layer tree for ${path || '(layer)'}`);
	if (occurrences !== 1) {
		throw new RenderError('INVALID_TARGET', occurrences === 0 ?
			`Layer is no longer in its document (${path || '(detached)'})` :
			`Layer appears more than once in its document (${path})`);
	}
	return { psd: record.psd, layer, path, record };
}

function collectTextLayers(start: readonly Layer[] | undefined, record: DocumentRecord | undefined): { changed: Layer[]; untracked: Layer[]; } {
	const changed: Layer[] = [];
	const untracked: Layer[] = [];
	const seen = new Set<Layer>();
	const walk = (layers: readonly Layer[] | undefined) => {
		for (const layer of layers ?? []) {
			if (seen.has(layer)) continue; // cycle: stop; resolveTarget already rejected it
			seen.add(layer);
			if (layer.text) {
				const baseline = record?.baselines?.get(layer);
				if (baseline === undefined) untracked.push(layer);
				else if (!valueEquals(snapshotText(layer.text), baseline)) changed.push(layer);
			}
			walk(layer.children);
		}
	};
	walk(start);
	return { changed, untracked };
}

/** Reports untracked text layers that still hold a cached bitmap. */
export function reportUntrackedTextWarnings(layers: readonly Layer[], options: NormalizedRenderOptions): void {
	const message = 'Text layer has a saved bitmap but no baseline; it may be out of date. Read with { trackChanges: true } to refresh edited text.';
	for (const layer of layers) {
		if (!hasCachedBitmap(layer)) continue;
		const warning: RenderWarning = { code: 'UNTRACKED_TEXT_BITMAP', layer, message };
		if (options.onWarning) options.onWarning(warning); // throwing rejects the request
		else console.warn('UNTRACKED_TEXT_BITMAP:', message);
	}
}

/** Nonzero imageData/canvas or valid rawData with a nonempty color channel count as a cache. */
export function hasCachedBitmap(layer: Layer): boolean {
	const { canvas, imageData, rawData } = layer;
	if (imageData && imageData.width > 0 && imageData.height > 0) return true;
	if (canvas && canvas.width > 0 && canvas.height > 0) return true;
	if (rawData && rawData.channels?.some(c => c.id >= 0 && (c.data?.length ?? 0) > 0)) return true;
	return false;
}

/** Builds a renderer that resolves targets, validates options and computes text changes. */
export function createRenderer(callback: RenderCallback): PsdRenderer {
	if (typeof callback !== 'function') throw new RenderError('INVALID_OPTIONS', 'createRenderer requires a callback function');
	return {
		render(target: Psd | Layer, options?: RenderOptions): Promise<Uint8Array> {
			try {
				const normalized = normalizeOptions(options);
				const info = resolveTarget(target);
				if (normalized.bounds === 'layer' && !info.layer) {
					throw new RenderError('INVALID_OPTIONS', "bounds: 'layer' is only valid for layer or group targets");
				}
				const { changed, untracked } = collectTextLayers(info.layer ? [info.layer] : info.psd.children,
		info.psd === info.record?.psd ? info.record : undefined);
				const changes: RenderChanges = { changedTextLayers: Object.freeze(changed.slice()), untrackedTextLayers: Object.freeze(untracked.slice()) };
				const request: RenderRequest = { psd: info.psd, changes, options: normalized };
				if (info.layer) (request as { layer?: Layer; }).layer = info.layer;
				// Snapshot of references and options happens synchronously; the engine fixes its own state.
				return Promise.resolve(callback(request)).then(png => {
					if (!(png instanceof Uint8Array)) {
						throw new RenderError('INVALID_OUTPUT', 'Renderer callback must resolve with a PNG Uint8Array');
					}
					return png;
				});
			} catch (error) {
				return Promise.reject(error);
			}
		},
	};
}

/** Exposed for the platform adapters (not part of the public API). */
export const renderInternals = {
	normalizeOptions,
	resolveTarget,
	collectTextLayers,
	hasCachedBitmap,
	reportUntrackedTextWarnings,
	valueEquals,
	snapshotText,
	RenderError,
};
