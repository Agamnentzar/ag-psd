import { RenderError, reportUntrackedTextWarnings, type RenderCallback } from '../render';
import { buildFixedInput, serializeTemporary, type FixedInput } from './isolation';
import {
	INITIAL_MARGIN, MAX_CONVERSIONS, checkBudget, contains, finalWindow, outputSize, safe,
	translate, union, withMargin, type Rect,
} from './geometry';
import { alphaBounds, sameOverlap, validatePng, type PixelProcessor, type PixelSurface } from './png';

/** Platform operations on temporary PSD bytes; no paths, pointers or canvases cross this boundary. */
export interface PhotoCraftEngine {
	/** Query the unique target text layer's bounds in temporary-PSD coordinates. */
	query(bytes: Uint8Array, step: string): Promise<Rect>;
	/** Convert temporary PSD bytes into an independent PNG byte array. */
	convert(bytes: Uint8Array, width: number, height: number, step: string): Promise<Uint8Array>;
	/** Pixel processing, loaded only when the request needs it. */
	pixels(): Promise<PixelProcessor>;
}

/** Builds the render callback shared by the CLI and WASM adapters. */
export function createPhotoCraftCallback(engine: PhotoCraftEngine): RenderCallback {
	return async request => {
		const input = buildFixedInput(request);
		// Warnings fire once per request, after the input is fixed; extensions never warn again.
		reportUntrackedTextWarnings(request.changes.untrackedTextLayers, request.options);
		let required: Rect | undefined;
		if (input.isolated && !input.strictWindow) {
			for (const rect of input.knownExtents) required = union(required, rect);
			// Query just the fixed text layer at the document origin, once per request.
			for (const layer of input.queryText) {
				const bounds = await engine.query(serializeTemporary(input, input.documentRect, layer), 'query');
				validateRect(bounds, 'query');
				required = union(required, bounds);
			}
			if (!required) throw new RenderError('EMPTY_RENDER', `No reliable content extent for ${input.path}`);
		}
		return runConversions(engine, input, required);
	};
}

function validateRect(r: Rect, what: string): void {
	if (!Array.isArray(r) || r.length !== 4 || r.some(v => typeof v !== 'number' || !Number.isSafeInteger(v)) ||
		!(r[2] > r[0] && r[3] > r[1])) {
		throw new RenderError('INVALID_OUTPUT', `Invalid ${what} rectangle`);
	}
}

interface Conversion {
	surface: PixelSurface;
	visible?: Rect;
	origin: Rect;
}

async function runConversions(engine: PhotoCraftEngine, input: FixedInput, required?: Rect): Promise<Uint8Array> {
	let previous: Conversion | undefined;
	let processor: PixelProcessor | undefined;
	for (let i = 0; i < MAX_CONVERSIONS; i++) {
		const origin = required ? withMargin(required, INITIAL_MARGIN * 2 ** i) : input.strictWindow ?? input.documentRect;
		const width = origin[2] - origin[0], height = origin[3] - origin[1];
		const png = await engine.convert(serializeTemporary(input, origin), width, height, `convert:${i + 1}`);
		validatePng(png, width, height);
		if (!input.isolated && !input.options.bounds && input.options.scale === 1) return png;
		processor ??= await engine.pixels();
		const surface = await processor.decode(png);
		if (surface.width !== width || surface.height !== height) {
			throw new RenderError('INVALID_OUTPUT', 'Decoded image dimensions differ from PNG header');
		}
		if (!required) return finish(processor, { surface, origin }, input);
		const alpha = alphaBounds(surface);
		const visible = alpha && translate(alpha, origin[0], origin[1]);
		const current = { surface, origin, visible };
		const touchesEdge = !!visible && (visible[0] <= origin[0] || visible[1] <= origin[1] ||
			visible[2] >= origin[2] || visible[3] >= origin[3]);
		const stable = previous && JSON.stringify(previous.visible) === JSON.stringify(visible) &&
			sameOverlap(previous.surface, [previous.origin[0], previous.origin[1]], surface, [origin[0], origin[1]]);
		// Extent-dependent isolates need a second, expanded conversion before their coverage can be
		// accepted: only two consistent inverse-mapped V values and matching overlap RGBA confirm it.
		if (contains(origin, required) && !touchesEdge && stable) {
			if (!visible) throw new RenderError('EMPTY_RENDER', `No visible content for ${input.path}`);
			return finish(processor, current, input);
		}
		// Reuse the same document-coordinate Q; no repeat queries or warnings.
		previous = current;
	}
	throw new RenderError('RENDER_EXTENT_UNCERTAIN', `Exceeded ${MAX_CONVERSIONS} conversions without confirming coverage for ${input.path}`);
}

async function finish(px: PixelProcessor, c: Conversion, input: FixedInput): Promise<Uint8Array> {
	const { origin } = c;
	const options = input.options;
	const window = finalWindow(input.documentRect, input.isolated, options, c.visible, input.path, input.strictWindow);
	const { width, height } = outputSize(window, options.scale);
	checkBudget([{ width, height }], input.fixedBytes);
	const relative: Rect = [safe(window[0] - origin[0], 'window'), safe(window[1] - origin[1], 'window'),
		safe(window[2] - origin[0], 'window'), safe(window[3] - origin[1], 'window')];
	if (relative[0] < 0 || relative[1] < 0 || relative[2] > c.surface.width || relative[3] > c.surface.height) {
		throw new RenderError('RENDER_LIMIT', `Final window lies outside the temporary canvas for ${input.path}`);
	}
	const png = await px.output(c.surface, relative, width, height, options.scale);
	validatePng(png, width, height);
	return png;
}
