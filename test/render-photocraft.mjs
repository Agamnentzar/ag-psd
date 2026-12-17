// Runnable example: render an edited text layer with the real PhotoCraft CLI.
// Usage: PHOTOCRAFT_CLI=/path/to/photocraft-cli node test/render-photocraft.mjs
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import '../initialize-canvas.js';
import { readPsd, setRenderer } from '../index.js';
import { createPhotoCraftRenderer } from '../photocraft.js';

if (!process.env.PHOTOCRAFT_CLI) throw new Error('Set PHOTOCRAFT_CLI to the photocraft-cli executable');
const renderer = createPhotoCraftRenderer({ executablePath: process.env.PHOTOCRAFT_CLI });
setRenderer(renderer);
const input = await readFile(new URL('text-simple.psd', import.meta.url));
const psd = readPsd(input, { useImageData: true, skipThumbnail: true, trackChanges: true });
const title = psd.children[0];
title.text.text = 'NEW';

// All three entry points return an independent PNG.
const documentPng = await psd.render();
const layerPng = await title.render();
const instancePng = await renderer.render(title, { bounds: 'layer' });
const results = new URL('../results/photocraft-example/', import.meta.url);
await mkdir(results, { recursive: true });
await writeFile(new URL('document.png', results), documentPng);
await writeFile(new URL('layer.png', results), layerPng);
await writeFile(new URL('instance.png', results), instancePng);
setRenderer(undefined);
console.log('wrote', results.pathname, documentPng.length, layerPng.length, instancePng.length);
