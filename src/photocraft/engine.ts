import type { Layer, Psd } from '../psd';
import { RenderError, reportUntrackedTextWarnings, type RenderCallback, type RenderRequest } from '../render';
import {
	buildFixedInput, queryCopy, serializeTemporary, serialize, type FixedInput,
} from './isolation';
import {
	MAX_CONVERSIONS, checkBudget, contains, finalWindow, outputSize, safe,
	translate, union, windowFor, withMargin, type Rect,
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

export interface EngineRequestInfo {
	path: string;
	untracked: readonly Layer[];
}

/** Builds the render callback shared by the CLI and WASM adapters. */
export function createPhotoCraftCallback(
	engine: PhotoCraftEngine, infoOf: (request: RenderRequest) => EngineRequestInfo,
): RenderCallback {
	return async request => {
		const { path, untracked } = infoOf(request);
		const input = buildFixedInput(request, path);
		// Warnings fire once per request, after the input is fixed; extensions never warn again.
		reportUntrackedTextWarnings(untracked, request.options);
		const queries = new Map<Layer, Rect>();
		let origin: Rect;
		let required: Rect | undefined;
		const strict = !!input.strictWindow;

		if (input.strictWindow) {
			// Strict 'layer' mode: fixed window L, no query and no alpha-derived V.
			// L may extend beyond the document canvas; only finalWindow applies clipDocument.
			origin = input.strictWindow;
		} else if (!input.isolated) {
			origin = input.documentRect;
		} else {
			// Only an isolated render whose window depends on V needs engine queries.
			for (const layer of input.queryText) await runQuery(engine, input, layer, queries);
			required = requiredFrom(input, queries);
			if (!required) throw new RenderError('EMPTY_RENDER', `No reliable content extent for ${path}`);
			origin = windowFor(required, input.margin);
		}
		return runConversions(engine, input, origin, required, strict);
	};
}

async function runQuery(engine: PhotoCraftEngine, input: FixedInput, original: Layer, queries: Map<Layer, Rect>): Promise<void> {
	const copy = queryCopy(input, original);
	if (!copy) throw new RenderError('UNSUPPORTED_GEOMETRY', `No fixed query copy for ${original.name ?? '(unnamed)'}`);
	// One text layer per query PSD, with the same cache handling, fonts, styles and write options.
	const ctx = { seen: new Map<object, any>() };
	const doc: Psd = cloneForQuery(input.doc, ctx);
	doc.children = [cloneForQuery(copy, ctx)];
	delete doc.rawCompositeData;
	delete doc.rawCompositeDataInfo;
	doc.imageData = transparent(doc.width, doc.height);
	const q = await engine.query(serialize(doc, { invalidateTextLayers: input.invalidateTextLayers }), 'query');
	validateRect(q, 'query');
	// The query canvas is the fixed document at origin (0,0), so Q is already in document coordinates.
	// originForQuery() is the single place that defines this mapping (RFC section 5.3.2, step 4).
	queries.set(original, translate(q, ...QUERY_ORIGIN));
}

function cloneForQuery(value: any, ctx: { seen: Map<object, any>; }): any {
	if (value === null || typeof value !== 'object') return value;
	if (value instanceof Uint8Array || value instanceof Uint8ClampedArray || value instanceof Uint16Array || value instanceof Float32Array) return value;
	if (ctx.seen.has(value)) return ctx.seen.get(value);
	const out: any = Array.isArray(value) ? [] : {};
	ctx.seen.set(value, out);
	if (Array.isArray(value)) for (const item of value) out.push(cloneForQuery(item, ctx));
	else for (const key of Object.keys(value)) out[key] = cloneForQuery((value as any)[key], ctx);
	return out;
}

/** Query canvases use the fixed document's origin; the engine returns temporary-PSD coordinates. */
export const QUERY_ORIGIN: readonly [number, number] = [0, 0];

function transparent(width: number, height: number) {
	return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

function validateRect(r: Rect, what: string): void {
	if (!Array.isArray(r) || r.length !== 4 || r.some(v => typeof v !== 'number' || !Number.isSafeInteger(v)) ||
		!(r[2] > r[0] && r[3] > r[1])) {
		throw new RenderError('INVALID_OUTPUT', `Invalid ${what} rectangle`);
	}
}

function requiredFrom(input: FixedInput, queries: Map<Layer, Rect>): Rect | undefined {
	let out: Rect | undefined;
	for (const r of input.knownExtents) out = union(out, r);
	for (const layer of input.queryText) {
		const q = queries.get(layer);
		if (!q) throw new RenderError('UNSUPPORTED_GEOMETRY', `Missing query result for ${layer.name ?? '(unnamed)'}`);
		out = union(out, q);
	}
	return out;
}

interface Conversion {
	png: Uint8Array;
	surface: PixelSurface;
	visible?: Rect;
	origin: Rect;
}

async function runConversions(
	engine: PhotoCraftEngine, input: FixedInput, firstOrigin: Rect, required: Rect | undefined, strict: boolean,
): Promise<Uint8Array> {
	let origin = firstOrigin;
	let conversions = 0;
	let previous: Conversion | undefined;
	let processor: PixelProcessor | undefined;
	const getProcessor = async () => processor ?? (processor = await engine.pixels());
	// clipDocument only narrows layer/group windows (RFC section 4); a document needs no re-encode for it.
	const needPixels = () => !!input.isolated || !!input.options.bounds || input.options.scale !== 1 ||
		(!!input.layer && !!input.options.clipDocument);

	while (conversions < MAX_CONVERSIONS) {
		conversions++;
		const width = origin[2] - origin[0], height = origin[3] - origin[1];
		const png = await engine.convert(serializeTemporary(input, origin), width, height, `convert:${conversions}`);
		validatePng(png, width, height);
		const px = needPixels() ? await getProcessor() : undefined;
		const surface = px ? await px.decode(png) : undefined;
		if (surface) validatePng(png, surface.width, surface.height);
		const visible = surface && !strict ? (() => {
			const r = alphaBounds(surface);
			return r ? translate(r, origin[0], origin[1]) : undefined;
		})() : undefined;
		const current: Conversion = { png, surface: surface!, visible, origin };

		if (!px || strict || !input.isolated || !required) {
			if (!surface) return png; // untouched whole-document PNG, structurally validated only
			return finish(px!, current, input, origin, visible);
		}
		const touchesEdge = !!visible && (visible[0] <= origin[0] || visible[1] <= origin[1] ||
			visible[2] >= origin[2] || visible[3] >= origin[3]);
		const requiredInside = contains(withMargin(origin, 0), required);
		const stable = previous ? JSON.stringify(previous.visible) === JSON.stringify(visible) &&
			sameOverlap(previous.surface, [previous.origin[0], previous.origin[1]], surface!, [origin[0], origin[1]]) : false;
		// Extent-dependent isolates need a second, expanded conversion before their coverage can be
		// accepted: only two consistent inverse-mapped V values and matching overlap RGBA confirm it.
		if (requiredInside && !touchesEdge && stable) {
			if (!visible) throw new RenderError('EMPTY_RENDER', `No visible content for ${input.path}`);
			return finish(px, current, input, origin, visible);
		}
		// Reuse the same document-coordinate Q; no repeat queries or warnings.
		previous = current;
		input.margin *= 2;
		const next = windowFor(required, input.margin);
		if (next[0] === origin[0] && next[1] === origin[1] &&
			next[2] === origin[2] && next[3] === origin[3]) {
			throw new RenderError('RENDER_EXTENT_UNCERTAIN', `Could not confirm coverage for ${input.path}`);
		}
		origin = next;
		checkBudget([{ width: origin[2] - origin[0], height: origin[3] - origin[1] }], input.fixedBytes);
	}
	throw new RenderError('RENDER_EXTENT_UNCERTAIN', `Exceeded ${MAX_CONVERSIONS} conversions without confirming coverage for ${input.path}`);
}

async function finish(px: PixelProcessor, c: Conversion, input: FixedInput, origin: Rect, visible?: Rect): Promise<Uint8Array> {
	const options = input.options;
	const window = finalWindow(input.psd, input.layer, options, visible ?? c.visible, input.path);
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

export { MAX_CONVERSIONS };
