import type { Bounds } from '../helpers';
import type { Layer, Psd } from '../psd';
import { RenderError, type NormalizedRenderOptions } from '../render';

export const MAX_CANVAS_SIDE = 30000;
export const MEMORY_BUDGET = 2 * 1024 * 1024 * 1024;
export const MAX_CONVERSIONS = 4;
export const INITIAL_MARGIN = 32;

export type Rect = [number, number, number, number]; // half-open [L, T, R, B)

export function safe(value: number, what: string): number {
	if (!Number.isSafeInteger(value)) throw new RenderError('RENDER_LIMIT', `${what} is not a safe integer`);
	return value;
}

export function rect(width: number, height: number, ox = 0, oy = 0): Rect {
	return [ox, oy, safe(ox + width, 'window right'), safe(oy + height, 'window bottom')];
}

export function translate(r: Rect, dx: number, dy: number): Rect {
	return [safe(r[0] + dx, 'left'), safe(r[1] + dy, 'top'), safe(r[2] + dx, 'right'), safe(r[3] + dy, 'bottom')];
}

export function intersect(a: Rect, b: Rect): Rect | undefined {
	const out: Rect = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
	return out[2] > out[0] && out[3] > out[1] ? out : undefined;
}

export function union(a: Rect | undefined, b: Rect | undefined): Rect | undefined {
	if (!a) return b;
	if (!b) return a;
	return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

export function contains(outer: Rect, inner: Rect): boolean {
	return outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3];
}

export function boundsRect(b: Bounds): Rect {
	return [b.left, b.top, b.right, b.bottom];
}

export function documentRect(psd: Psd): Rect {
	return [0, 0, psd.width, psd.height];
}

/** Valid current layer four sides in document coordinates. */
export function layerBounds(layer: Layer): Rect | undefined {
	const { left, top, right, bottom } = layer;
	if (![left, top, right, bottom].every(v => typeof v === 'number' && Number.isFinite(v) && Number.isSafeInteger(v))) return undefined;
	const r: Rect = [left!, top!, right!, bottom!];
	if (!(r[2] > r[0] && r[3] > r[1])) return undefined;
	return r;
}

export function requireLayerBounds(layer: Layer, path: string): Rect {
	const r = layerBounds(layer);
	if (!r) throw new RenderError('INVALID_LAYER_BOUNDS', `Missing or invalid layer bounds for ${path}`);
	return r;
}

/** Final window in unscaled document coordinates (RFC section 4). */
export function finalWindow(
	psd: Psd, layer: Layer | undefined, options: NormalizedRenderOptions,
	visible: Rect | undefined, path: string,
): Rect {
	const D = documentRect(psd);
	let window: Rect | undefined;
	if (!layer) {
		if (options.bounds === 'layer') throw new RenderError('INVALID_OPTIONS', "Document targets do not accept bounds: 'layer'");
		window = options.bounds ? intersect(D, boundsRect(options.bounds)) : D;
	} else {
		if (options.bounds === 'layer') {
			window = requireLayerBounds(layer, path);
		} else {
			if (!visible) throw new RenderError('EMPTY_RENDER', `No visible content for ${path}`);
			window = options.bounds ? intersect(visible, boundsRect(options.bounds)) : visible;
		}
		if (window && options.clipDocument) window = intersect(window, D);
	}
	if (!window) throw new RenderError('EMPTY_RENDER', `Requested rectangle does not intersect visible content (${path})`);
	return window;
}

/** max(1, round(length * scale)) for both axes; checks limits before allocating. */
export function outputSize(window: Rect, scale: number): { width: number; height: number; } {
	const width = Math.max(1, Math.round((window[2] - window[0]) * scale));
	const height = Math.max(1, Math.round((window[3] - window[1]) * scale));
	if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width > MAX_CANVAS_SIDE || height > MAX_CANVAS_SIDE ||
		width * height * 4 > MEMORY_BUDGET) {
		throw new RenderError('RENDER_LIMIT', `Output size ${width}x${height} exceeds limits`);
	}
	return { width, height };
}

/** Byte budget for the surfaces held during one request, estimated by actual bit depth. */
export function checkBudget(parts: readonly { width: number; height: number; bytesPerPixel?: number; }[], extra = 0): void {
	let total = extra;
	for (const p of parts) {
		const bpp = p.bytesPerPixel ?? 4;
		if (!(p.width > 0 && p.height > 0 && Number.isSafeInteger(p.width) && Number.isSafeInteger(p.height))) {
			throw new RenderError('RENDER_LIMIT', `Invalid surface size ${p.width}x${p.height}`);
		}
		if (p.width > MAX_CANVAS_SIDE || p.height > MAX_CANVAS_SIDE) {
			throw new RenderError('RENDER_LIMIT', `Surface ${p.width}x${p.height} exceeds the ${MAX_CANVAS_SIDE}px side limit`);
		}
		const size = safe(p.width * p.height * bpp, 'surface bytes');
		total += size;
		if (total > MEMORY_BUDGET) throw new RenderError('RENDER_LIMIT', 'Render memory budget exceeded');
	}
}

/** Expand a required coverage region by a margin, without exceeding canvas limits. */
export function withMargin(r: Rect, margin: number): Rect {
	const out: Rect = [r[0] - margin, r[1] - margin, r[2] + margin, r[3] + margin];
	for (const v of out) safe(v, 'extent');
	if (out[2] - out[0] > MAX_CANVAS_SIDE || out[3] - out[1] > MAX_CANVAS_SIDE) {
		throw new RenderError('RENDER_LIMIT', 'Required extent exceeds the canvas side limit');
	}
	return out;
}

/** Top-left of a temporary canvas covering `required`, with the requested margin. */
export function windowFor(required: Rect, margin: number): Rect {
	return withMargin(required, margin);
}
