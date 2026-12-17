// Copies build-time assets that TypeScript does not emit.
// `npm run build` runs `clean.js` (which removes dist/ and dist-es/) first, so
// this script must run after both tsc invocations. See package.json#scripts.build.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const glueSource = join(root, 'src/wasm/ag-psd-photocraft.js');
const glueTypes = join(root, 'src/wasm/ag-psd-photocraft.d.ts');
const manifestPath = join(root, 'photocraft-wasm/manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const glueBytes = readFileSync(glueSource);
const sha256 = createHash('sha256').update(glueBytes).digest('hex');
if (glueBytes.length !== manifest.glue.bytes || sha256 !== manifest.glue.sha256) {
	throw new Error(`Glue JS does not match ${manifestPath} (${glueBytes.length} bytes, sha256 ${sha256})`);
}

// The ESM glue is mirrored next to both compiled outputs. `dist*/photocraft/wasmGlue.js`
// loads `../wasm/ag-psd-photocraft.js` with a native dynamic import.
for (const out of ['dist', 'dist-es']) {
	const wasmDir = join(root, out, 'wasm');
	mkdirSync(wasmDir, { recursive: true });
	copyFileSync(glueSource, join(wasmDir, 'ag-psd-photocraft.js'));
	copyFileSync(glueTypes, join(wasmDir, 'ag-psd-photocraft.d.ts'));
}

// Keep the declared package.json type for each copy: dist is CommonJS, dist-es is ESM.
// The glue is always an ES module, so give it an explicit .mjs-free ESM scope.
for (const out of ['dist', 'dist-es']) {
	writeFileSync(join(root, out, 'wasm/package.json'), '{"type":"module"}\n');
}
console.log(`Verified glue (${glueBytes.length} bytes, sha256 ${sha256.slice(0, 12)}…) and mirrored it to dist/wasm and dist-es/wasm`);
