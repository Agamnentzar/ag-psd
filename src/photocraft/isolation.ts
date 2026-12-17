import { ChannelID, type Layer, type LayerMaskData, type Psd, type PixelData } from '../psd';
import { getCompositeImageData, getLayerMaskImageData, getLayerRealMaskImageData } from '../psdReader';
import { RenderError, getHadLayersOnRead, hasCachedBitmap } from '../render';
import { writePsdUint8Array } from '../index';
import type { NormalizedRenderOptions, RenderRequest } from '../render';
import { checkBudget, safe, documentRect, requireLayerBounds, union, type Rect } from './geometry';

export interface FixedInput {
	/** Deep, fixed document in original document coordinates (never exposed to the caller). */
	doc: Psd;
	options: NormalizedRenderOptions;
	path: string;
	documentRect: Rect;
	/** Document-coordinate coverage estimates from bitmaps, vectors, placed corners, etc. */
	knownExtents: Rect[];
	/** Text layers requiring an engine query for reliable coverage. */
	queryText: Layer[];
	/** Strict 'layer' window (no query, no alpha scan). */
	strictWindow?: Rect;
	/** Whether the temporary canvas needs to be arranged (isolated render). */
	isolated: boolean;
	compositeSource: 'transparent' | 'transparent-layer' | 'flat';
	fixedBytes: number;
	invalidateTextLayers: boolean;
}

interface CopyContext { seen: Map<object, any>; }

/** Plain structural copy, with independent typed-array copies and shared-reference dedup. */
function clonePlain(value: any, ctx: CopyContext): any {
	if (value === null || typeof value !== 'object') return value;
	if (value instanceof Uint8Array || value instanceof Uint8ClampedArray || value instanceof Uint16Array || value instanceof Float32Array) {
		let out = ctx.seen.get(value);
		if (!out) { out = value.slice(); ctx.seen.set(value, out); }
		return out;
	}
	if (Array.isArray(value)) {
		const out: any[] = [];
		if (ctx.seen.has(value)) return ctx.seen.get(value);
		ctx.seen.set(value, out);
		for (const item of value) out.push(clonePlain(item, ctx));
		return out;
	}
	if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return value;
	const out: any = {};
	if (ctx.seen.has(value)) return ctx.seen.get(value);
	ctx.seen.set(value, out);
	for (const key of Object.keys(value)) out[key] = clonePlain(value[key], ctx);
	return out;
}

const pixelSize = (p: PixelData | undefined): number => p?.data.byteLength ?? 0;

function fixedPixelData(data: PixelData | undefined, ctx: CopyContext): PixelData | undefined {
	if (!data) return undefined;
	return { width: data.width, height: data.height, data: clonePlain(data.data, ctx) as any };
}

/** Copy a layer's pixel carrier into fixed imageData; returns byte estimate. */
function fixLayerPixels(original: Layer, copy: Layer, ctx: CopyContext, drop: boolean): number {
	if (drop) {
		preserveRawMasks(original, copy, ctx);
		return 0;
	}
	if (original.imageData) {
		copy.imageData = fixedPixelData(original.imageData, ctx);
		return pixelSize(copy.imageData);
	}
	if (original.canvas) {
		const c = original.canvas;
		copy.imageData = fixedPixelData(c.getContext('2d')!.getImageData(0, 0, c.width, c.height), ctx);
		return pixelSize(copy.imageData);
	}
	if (original.rawData) {
		copy.rawData = clonePlain(original.rawData, ctx);
		return copy.rawData!.channels.reduce((n, ch) => n + (ch.data?.byteLength ?? 0), 0);
	}
	return 0;
}

/** Keep mask boundaries, flags and decoded pixels when dropping raw color channels. */
function preserveRawMasks(original: Layer, copy: Layer, ctx: CopyContext): void {
	if (!original.rawData) return;
	if (copy.mask && !copy.mask.imageData && original.rawData.channels.some(c => c.id === ChannelID.UserMask)) {
		copy.mask.imageData = fixedPixelData(getLayerMaskImageData(original), ctx);
	}
	if (copy.realMask && !copy.realMask.imageData && original.rawData.channels.some(c => c.id === ChannelID.RealUserMask)) {
		copy.realMask.imageData = fixedPixelData(getLayerRealMaskImageData(original), ctx);
	}
}

function fixedMask(mask: LayerMaskData | undefined, ctx: CopyContext): LayerMaskData | undefined {
	if (!mask) return undefined;
	const out: LayerMaskData = clonePlain(mask, ctx);
	delete out.canvas;
	if (mask.imageData) out.imageData = fixedPixelData(mask.imageData, ctx);
	if (mask.canvas && !out.imageData) {
		out.imageData = fixedPixelData(mask.canvas.getContext('2d')!.getImageData(0, 0, mask.canvas.width, mask.canvas.height), ctx);
	}
	return out;
}

/** Effective bitmap rectangle used by the writer, in document coordinates. */
export function effectiveLayerExtent(layer: Layer): Rect | undefined {
	const left = layer.left ?? 0, top = layer.top ?? 0;
	if (layer.rawData) {
		const r: Rect = [layer.left ?? 0, layer.top ?? 0, layer.right ?? 0, layer.bottom ?? 0];
		return r[2] > r[0] && r[3] > r[1] ? r : undefined;
	}
	const data = layer.imageData ?? (layer.canvas ? { width: layer.canvas.width, height: layer.canvas.height } : undefined);
	if (!data || !(data.width > 0 && data.height > 0)) return undefined;
	return [left, top, safe(left + data.width, 'extent right'), safe(top + data.height, 'extent bottom')];
}

/** Finite-support effect growth we understand; anything else is unsupported geometry. */
function effectExtent(layer: Layer, base: Rect | undefined, path: string): Rect | undefined {
	const e = (layer as any).effects;
	if (!e || e.disabled) return base;
	let out = base;
	const px = (v: any): number | undefined => {
		if (v === undefined || v === null) return undefined;
		if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
		if (v.units === 'Pixels' && typeof v.value === 'number' && Number.isFinite(v.value)) return v.value;
		return undefined;
	};
	const items: any[] = [
		...(Array.isArray(e.dropShadow) ? e.dropShadow : []),
		...(Array.isArray(e.innerShadow) ? e.innerShadow : []),
		...(Array.isArray(e.stroke) ? e.stroke : []),
		e.outerGlow, e.innerGlow, e.bevel, e.satin,
	].filter(Boolean);
	for (const item of items) {
		if (item.enabled === false || item.present === false) continue;
		const size = px(item.size);
		const distance = px(item.distance);
		if (size === undefined || size < 0 || (item.distance !== undefined && distance === undefined)) {
			throw new RenderError('UNSUPPORTED_GEOMETRY', `Unsupported effect size/distance on ${path}`);
		}
		const pad = Math.ceil(size + (distance ?? 0)) + 2;
		if (out) {
			out = [safe(out[0] - pad, 'extent'), safe(out[1] - pad, 'extent'), safe(out[2] + pad, 'extent'), safe(out[3] + pad, 'extent')];
		}
	}
	return out;
}

/** Translate all document-space geometry by (-ox, -oy); refuse unsafe coordinates. */
export function translateLayer(layer: Layer, ox: number, oy: number, path: string): void {
	const shift = (r: any) => {
		if (!r) return;
		if (r.left !== undefined) r.left = safe(r.left - ox, 'left');
		if (r.right !== undefined) r.right = safe(r.right - ox, 'right');
		if (r.top !== undefined) r.top = safe(r.top - oy, 'top');
		if (r.bottom !== undefined) r.bottom = safe(r.bottom - oy, 'bottom');
	};
	shift(layer);
	shift(layer.mask);
	shift(layer.realMask);
	if (layer.text?.transform) {
		const t = layer.text.transform.slice();
		if (t.length >= 6) { t[4] = t[4] - ox; t[5] = t[5] - oy; }
		layer.text.transform = t;
	}
	if (layer.vectorMask?.paths) {
		for (const p of layer.vectorMask.paths) for (const k of p.knots ?? []) {
			const pts = k.points.slice();
			for (let i = 0; i + 1 < pts.length; i += 2) { pts[i] -= ox; pts[i + 1] -= oy; }
			k.points = pts;
		}
	}
	if (layer.placedLayer) {
		for (const key of ['transform', 'nonAffineTransform'] as const) {
			const arr = layer.placedLayer[key];
			if (!arr) continue;
			const pts = arr.slice();
			for (let i = 0; i + 1 < pts.length; i += 2) { pts[i] -= ox; pts[i + 1] -= oy; }
			(layer.placedLayer as any)[key] = pts;
		}
	}
	if (layer.artboard?.rect) shift(layer.artboard.rect);
	for (const f of (layer as any).filterEffectsMasks ?? []) { shift(f); if (f.extra) shift(f.extra); }
	if (layer.vectorMask?.clipboard) {
		throw new RenderError('UNSUPPORTED_GEOMETRY', `Vector mask clipboard coordinates on ${path} cannot be translated`);
	}
}

/** Query text geometry is only reliable for horizontal point text with a translation-only transform. */
function queryableText(layer: Layer, path: string): void {
	const t = layer.text!;
	// TODO: path text, box text, warp, rotation/scale transforms are not verified.
	if (t.shapeType === 'box' || (t.warp && t.warp.style && t.warp.style !== 'none') || t.textOnPath ||
		t.orientation === 'vertical' ||
		(t.transform && t.transform.some((v, i) => i < 4 ? v !== (i === 0 || i === 3 ? 1 : 0) : false))) {
		throw new RenderError('UNSUPPORTED_GEOMETRY', `Unsupported text geometry for query on ${path}`);
	}
}

/** Gather reliable extents and text queries over the fixed target subtree. */
function gatherExtents(layers: readonly Layer[], known: Rect[], queries: Layer[], path: string): void {
	const walk = (items: readonly Layer[], names: string[]) => {
		for (const layer of items) {
			if (layer.hidden) continue;
			const here = [...names, layer.name ?? '(unnamed)'];
			let extent = effectiveLayerExtent(layer);
			if (layer.text && !hasCachedBitmap(layer)) {
				queryableText(layer, here.join(' / '));
				queries.push(layer);
				extent = undefined;
			}
			extent = effectExtent(layer, extent, here.join(' / '));
			if (extent) known.push(extent);
			if (layer.vectorMask?.paths?.length) {
				for (const p of layer.vectorMask.paths) for (const k of p.knots) {
					for (let i = 0; i + 1 < k.points.length; i += 2) {
						known.push([k.points[i], k.points[i + 1], k.points[i] + 1, k.points[i + 1] + 1]);
					}
				}
			}
			if (layer.placedLayer?.transform) {
				const pts = layer.placedLayer.transform;
				let r: Rect | undefined;
				for (let i = 0; i + 1 < pts.length; i += 2) {
					r = union(r, [pts[i], pts[i + 1], pts[i] + 1, pts[i + 1] + 1]);
				}
				if (r) known.push(r);
			}
			for (const f of (layer as any).filterEffectsMasks ?? []) {
				if (f.right > f.left && f.bottom > f.top) known.push([f.left, f.top, f.right, f.bottom]);
			}
			walk(layer.children ?? [], here);
		}
	};
	walk(layers, path === '(document)' ? [] : [path]);
}

function transparentData(width: number, height: number): PixelData {
	return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

/** Build the fixed input synchronously, before the first await in the renderer. */
export function buildFixedInput(request: RenderRequest): FixedInput {
	const { psd, layer, changes, options, path } = request;
	const changed = new Set(changes.changedTextLayers);
	const ctx: CopyContext = { seen: new Map() };
	let fixedBytes = 0;

	const copyLayer = (original: Layer): Layer => {
		const { children, canvas, imageData, rawData, mask, realMask, ...metadata } = original;
		const copy: Layer = clonePlain(metadata, ctx);
		const drop = changed.has(original) && !!original.text;
		copy.mask = fixedMask(mask, ctx);
		copy.realMask = fixedMask(realMask, ctx);
		fixedBytes += fixLayerPixels(original, copy, ctx, drop);
		fixedBytes += pixelSize(copy.mask?.imageData) + pixelSize(copy.realMask?.imageData);
		if (children) copy.children = children.map(copyLayer);
		return copy;
	};

	const targetLayers: Layer[] = layer ? [layer] : (psd.children ?? []);
	const copiedTargets = targetLayers.map(copyLayer);
	if (layer) {
		copiedTargets[0].hidden = false; // force target visible
		copiedTargets[0].clipping = false; // remove dependency on layers below the target
	}

	const metadata: Record<string, unknown> = {};
	for (const key of Object.keys(psd)) {
		if (['children', 'canvas', 'imageData', 'rawCompositeData', 'rawCompositeDataInfo', 'imageResources',
			'thumbnail', 'thumbnailRaw', 'engineData', 'engineData2'].includes(key)) continue;
		metadata[key] = (psd as any)[key];
	}
	const doc: Psd = clonePlain(metadata, ctx) as Psd;
	if (psd.imageResources) {
		const { thumbnail, thumbnailRaw, layerComps, ...resources } = psd.imageResources;
		doc.imageResources = clonePlain(resources, ctx);
	}

	const hadLayersOnRead = getHadLayersOnRead(psd);
	const currentHasLayers = !!(psd.children && psd.children.length);
	const compositeSource: FixedInput['compositeSource'] = layer ? 'transparent' :
		currentHasLayers ? 'transparent' : hadLayersOnRead === true ? 'transparent-layer' :
			(psd.imageData || psd.canvas || psd.rawCompositeData) ? 'flat' : 'transparent';

	if (compositeSource === 'flat') {
		checkBudget([doc]);
		const data = psd.imageData ?? (psd.canvas ? psd.canvas.getContext('2d')!.getImageData(0, 0, psd.canvas.width, psd.canvas.height) : getCompositeImageData(psd));
		if (data) {
			doc.imageData = fixedPixelData(data, ctx);
			fixedBytes += pixelSize(doc.imageData);
		}
		const layersAllowed = (doc.colorMode ?? 3) !== 0 && (doc.colorMode ?? 3) !== 2; // not Bitmap/Indexed
		if (layersAllowed && doc.imageData) {
			doc.children = [{ name: 'composite', left: 0, top: 0, right: doc.width, bottom: doc.height, imageData: doc.imageData }];
		}
	} else if (compositeSource === 'transparent-layer') {
		checkBudget([doc]);
		doc.children = [{ name: 'transparent', left: 0, top: 0, right: doc.width, bottom: doc.height, imageData: transparentData(doc.width, doc.height) }];
		fixedBytes += doc.width * doc.height * 4;
	} else {
		doc.children = copiedTargets;
	}

	const knownExtents: Rect[] = [];
	const queryText: Layer[] = [];
	if (layer && options.bounds !== 'layer') gatherExtents(copiedTargets, knownExtents, queryText, path);
	const strictWindow = layer && options.bounds === 'layer' ? requireLayerBounds(layer, path) : undefined;
	return {
		doc, options, path,
		documentRect: documentRect(psd),
		knownExtents, queryText,
		strictWindow, isolated: !!layer,
		compositeSource, fixedBytes,
		invalidateTextLayers: changed.size > 0,
	};
}

/** Serialize a fresh copy of the fixed document with the temporary origin applied exactly once. */
export function serializeTemporary(input: FixedInput, origin: Rect, queryLayer?: Layer): Uint8Array {
	const ox = origin[0], oy = origin[1];
	const width = origin[2] - origin[0], height = origin[3] - origin[1];
	checkBudget([{ width, height }, { width, height }], input.fixedBytes);
	const source = queryLayer ? { ...input.doc, children: [queryLayer] } : input.doc;
	const doc: Psd = clonePlain(source, { seen: new Map() });
	doc.width = width;
	doc.height = height;
	if (ox !== 0 || oy !== 0) {
		const walk = (layers: readonly Layer[] | undefined, names: string[]) => {
			for (const l of layers ?? []) {
				const here = [...names, l.name ?? '(unnamed)'].join(' / ');
				translateLayer(l, ox, oy, here);
				walk(l.children, [...names, l.name ?? '(unnamed)']);
			}
		};
		walk(doc.children, input.path === '(document)' ? [] : [input.path]);
	}
	// Transparent composite placeholder at the temporary canvas size.
	if (input.compositeSource !== 'flat') doc.imageData = transparentData(width, height);
	else if (doc.imageData && (ox !== 0 || oy !== 0)) {
		// Flat input has no layer translation; an off-origin flat canvas is unsupported.
		throw new RenderError('UNSUPPORTED_GEOMETRY', 'Flat composite input requires the original canvas origin');
	}
	try {
		return writePsdUint8Array(doc, { invalidateTextLayers: input.invalidateTextLayers, noBackground: true });
	} catch (e) {
		throw new RenderError('PSD_WRITE_FAILED', `Failed to serialize temporary PSD: ${message(e)}`, e);
	}
}

export function message(e: unknown): string { return e instanceof Error ? e.message : String(e); }
