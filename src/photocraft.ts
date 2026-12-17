import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { RenderError, type PsdRenderer } from './index';
import { createCliRenderer, type CliHost, type PhotoCraftRendererOptions } from './photocraft/cli';

const run = promisify(execFile);
const MAX_QUERY_BYTES = 8 * 1024 * 1024;
const MAX_STDERR = 32 * 1024;

export type { PhotoCraftRendererOptions };

/** Node.js adapter for the PhotoCraft CLI. Creating the renderer starts no process. */
export function createPhotoCraftRenderer({
	executablePath = 'photocraft-cli', tempDirectory = tmpdir(),
}: PhotoCraftRendererOptions = {}): PsdRenderer {
	if (typeof executablePath !== 'string' || typeof tempDirectory !== 'string') {
		throw new RenderError('INVALID_OPTIONS', 'executablePath and tempDirectory must be strings');
	}
	const host: CliHost = {
		async tempDir(): Promise<string> {
			try {
				return await mkdtemp(resolve(tempDirectory, 'ag-psd-'));
			} catch (e) {
				throw new RenderError('TEMP_IO_FAILED', 'Failed to create temporary directory', e);
			}
		},
		async cleanup(dir: string): Promise<void> {
			try {
				await rm(dir, { recursive: true, force: true });
			} catch (e) {
				throw new RenderError('TEMP_IO_FAILED', 'Failed to clean up temporary directory', e);
			}
		},
		async run(args: readonly string[], step: string): Promise<{ stdout: Uint8Array; }> {
			let result: { stdout: string; stderr: string; };
			try {
				result = await run(executablePath, args as string[], {
					windowsHide: true,
					maxBuffer: MAX_QUERY_BYTES,
					encoding: 'buffer',
				} as any) as any;
			} catch (e: any) {
				const code = e?.code;
				const diagnostics = {
					step,
					exitCode: typeof code === 'number' ? code : undefined,
					signal: typeof e?.signal === 'string' ? e.signal : undefined,
					stderr: bounded(e?.stderr),
				};
				if (code === 'ENOENT') {
					throw new RenderError('CLI_NOT_FOUND', `PhotoCraft CLI not found during ${step}`, e, diagnostics);
				}
				throw new RenderError('CLI_FAILED', `PhotoCraft CLI failed during ${step}: ${typeof code === 'number' ? `exit ${code}` : message(e)}`, e, diagnostics);
			}
			return { stdout: new Uint8Array(result.stdout as any) };
		},
		async write(file: string, bytes: Uint8Array): Promise<void> {
			try { await writeFile(file, bytes); }
			catch (e) { throw new RenderError('TEMP_IO_FAILED', 'Failed to write temporary PSD', e); }
		},
		async read(file: string): Promise<Uint8Array> {
			try { return new Uint8Array(await readFile(file)); }
			catch (e) { throw new RenderError('INVALID_OUTPUT', 'PhotoCraft did not produce a PNG', e); }
		},
		join: (dir, name) => join(dir, name),
		maxQueryBytes: MAX_QUERY_BYTES,
	};
	return createCliRenderer(host);
}

function bounded(stderr: any): string | undefined {
	if (!stderr) return undefined;
	const text = Buffer.isBuffer(stderr) ? stderr.toString('utf8') : String(stderr);
	return text.length > MAX_STDERR ? text.slice(0, MAX_STDERR) : text;
}

function message(e: any): string { return e instanceof Error ? e.message : String(e); }
