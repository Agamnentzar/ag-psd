// Whole-document smoke test using the browser adapter from a local build.
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import '../../initialize-canvas.js';
import ag from '../../index.js';

const { createPhotoCraftRenderer } = createRequire(import.meta.url)('../../photocraft-wasm');
const [wasm, psd, output] = process.argv.slice(2);
if (!output) throw new Error('Usage: node render.mjs main-app.wasm input.psd output.png');
const renderer = await createPhotoCraftRenderer({ wasm: await readFile(wasm) });
const doc = ag.readPsd(await readFile(psd), { useImageData: true, skipThumbnail: true, trackChanges: true });
await writeFile(output, await renderer.render(doc), { flag: 'wx' });
