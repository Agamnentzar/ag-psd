import { createRenderer, RenderError } from '../render';
import { writePsdUint8Array } from '../index';
import { createPhotoCraftCallback, type PhotoCraftEngine } from './engine';
import { engineRequestInfo } from './engineRequest';
import { setSerializer } from './isolation';
import { nodePixels } from './nodePixels';
import { validatePng, type PixelProcessor } from './png';
import type { Rect } from './geometry';

export interface PhotoCraftRendererOptions {
	/** Path to the PhotoCraft CLI. Defaults to `photocraft-cli` on PATH. */
	executablePath?: string;
	/** Existing parent directory for temporary files. Defaults to the system temp directory. */
	tempDirectory?: string;
}

export interface CliHost {
	/** Create an isolated directory for one engine step and return its path. */
	tempDir(): Promise<string>;
	/** Remove only the directory created by tempDir. */
	cleanup(dir: string): Promise<void>;
	run(args: readonly string[], step: string): Promise<{ stdout: Uint8Array; }>;
	write(file: string, bytes: Uint8Array): Promise<void>;
	read(file: string): Promise<Uint8Array>;
	join(dir: string, name: string): string;
	maxQueryBytes: number;
}

/**
 * Run one engine step in an isolated temporary directory, cleaning up on every exit path.
 * A clean-up failure is attached to the primary error (or reported alone if the step succeeded),
 * never allowed to replace the step's own error and diagnostics (RFC section 5.4).
 */
async function withTempDir<T>(host: CliHost, step: string, body: (dir: string) => Promise<T>): Promise<T> {
	const dir = await host.tempDir();
	let result: T;
	try {
		result = await body(dir);
	} catch (primary) {
		try { await host.cleanup(dir); }
		catch (cleanup) { attachCleanupError(primary, cleanup, step); }
		throw primary;
	}
	try {
		await host.cleanup(dir);
	} catch (cleanup) {
		throw new RenderError('TEMP_IO_FAILED', `Failed to clean up temporary directory after ${step}`, cleanup, { step });
	}
	return result;
}

function attachCleanupError(primary: unknown, cleanup: unknown, step: string): void {
	const reason = cleanup instanceof Error ? cleanup.message : String(cleanup);
	// RenderError.diagnostics is readonly for consumers; attachCleanupError is the one place that
	// augments it with the clean-up reason while keeping the primary error and its fields intact.
	if (primary instanceof RenderError) {
		Object.assign(primary, { diagnostics: { ...primary.diagnostics, step, cleanupError: reason } });
	} else if (primary && typeof primary === 'object') {
		(primary as any).cleanupError = reason;
	}
}

/** Creates the shared PhotoCraft renderer backed by a Node.js CLI host. */
export function createCliRenderer(host: CliHost) {
	setSerializer(writePsdUint8Array);
	const engine: PhotoCraftEngine = {
		async query(bytes: Uint8Array, step: string): Promise<Rect> {
			return withTempDir(host, step, async dir => {
				const input = host.join(dir, 'query.psd');
				await host.write(input, bytes);
				const { stdout } = await host.run(['info', '--detail', input], step);
				return parseInfoDetail(stdout, host.maxQueryBytes);
			});
		},
		async convert(bytes: Uint8Array, width: number, height: number, step: string): Promise<Uint8Array> {
			return withTempDir(host, step, async dir => {
				const input = host.join(dir, 'in.psd');
				const output = host.join(dir, 'out.png');
				await host.write(input, bytes);
				await host.run(['convert', input, output], step);
				const png = await host.read(output);
				validatePng(png, width, height);
				return png;
			});
		},
		async pixels(): Promise<PixelProcessor> { return nodePixels(); },
	};
	return createRenderer(createPhotoCraftCallback(engine, engineRequestInfo));
}

/** `info --detail` gives [x, y, width, height] for the unique target layer. */
export function parseInfoDetail(stdout: Uint8Array, maxBytes: number): Rect {
	if (stdout.byteLength > maxBytes) throw new RenderError('RENDER_LIMIT', 'CLI query output exceeds the buffer limit');
	let json: any;
	try {
		json = JSON.parse(Buffer.from(stdout).toString('utf8'));
	} catch (e) {
		throw new RenderError('INVALID_OUTPUT', 'CLI info --detail did not return JSON', e);
	}
	const layers = json?.layers;
	if (!Array.isArray(layers) || layers.length !== 1) {
		throw new RenderError('INVALID_OUTPUT', `CLI query must describe exactly one layer (got ${Array.isArray(layers) ? layers.length : 'none'})`);
	}
	const b = layers[0]?.bounds;
	if (!Array.isArray(b) || b.length !== 4 || b.some((v: any) => typeof v !== 'number' || !Number.isSafeInteger(v))) {
		throw new RenderError('INVALID_OUTPUT', 'CLI query layer bounds are missing or invalid');
	}
	const [x, y, w, h] = b;
	if (!(w > 0 && h > 0)) throw new RenderError('EMPTY_RENDER', 'CLI query reported empty text bounds');
	const rect: Rect = [x, y, x + w, y + h];
	if (rect.some(v => !Number.isSafeInteger(v))) throw new RenderError('RENDER_LIMIT', 'CLI query bounds overflow');
	return rect;
}
