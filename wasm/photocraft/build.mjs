// Reproducible build of the version-matched WASM binding.
// Usage: node wasm/photocraft/build.mjs  (requires cargo, wasm32-unknown-unknown,
// wasm-bindgen 0.2.130, wasm-opt and a read-only PhotoCraft checkout).
//
// The PhotoCraft crates are path dependencies outside npm's runtime dependency
// graph. Supply their checkout with PHOTOCRAFT_ROOT (defaults to a sibling of the
// drive root, resolved from Cargo.toml's relative paths) and pin its revision.
// The build is optional: ordinary npm install, compile, read/write and CLI use
// never invoke cargo, wasm-bindgen or this script.
import { execFileSync } from 'node:child_process';
import { mkdir, copyFile, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const TARGET = join(REPO, 'results', 'wasm-build');
const GLUE = join(TARGET, 'glue');
const OUT = join(REPO, 'photocraft-wasm', 'wasm');
const NAME = 'ag-psd-photocraft';
const REVISION = '534b66ceded2fc98b1d10f83562b61fbaa59b93f';
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });

// Resolve the checkout explicitly. Cargo.toml stores relative paths so that the
// lockfile and the crate list stay stable; this script verifies where they point.
const catalog = await readFile(join(HERE, 'Cargo.toml'), 'utf8');
const crateRoot = join(HERE, ...catalog.match(/photocraft-io\s*=\s*\{\s*path\s*=\s*"([^"]+)"/)[1].split('/').slice(0, -1));
// PHOTOCRAFT_ROOT is the crate workspace root (the directory containing crates/),
// i.e. the PhotoCraft checkout itself when crates/ lives at its top level.
const photocraftRoot = process.env.PHOTOCRAFT_ROOT || join(crateRoot, '..');
let head;
try { head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: photocraftRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
catch (e) { throw new Error(`Cannot read the PhotoCraft checkout at ${photocraftRoot}; set PHOTOCRAFT_ROOT`, { cause: e }); }
if (head !== REVISION) throw new Error(`PhotoCraft revision mismatch: ${head} (expected ${REVISION})`);
if (resolve(join(photocraftRoot, 'crates')) !== resolve(crateRoot)) {
	throw new Error(`Cargo.toml path does not point into ${photocraftRoot}/crates; update it or set PHOTOCRAFT_ROOT`);
}
console.log(`PhotoCraft ${REVISION} at ${photocraftRoot}`);

await mkdir(OUT, { recursive: true });
run('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown', '--offline'], {
	cwd: HERE, env: { ...process.env, CARGO_TARGET_DIR: TARGET },
});
run('wasm-opt', ['-Oz', join(TARGET, 'wasm32-unknown-unknown', 'release', 'ag_psd_photocraft_wasm.wasm'),
	'-o', join(TARGET, `${NAME}.opt.wasm`)]);
run('wasm-bindgen', ['--target', 'web', '--out-dir', GLUE, '--out-name', NAME, join(TARGET, `${NAME}.opt.wasm`)]);
for (const f of [`${NAME}.js`, `${NAME}.d.ts`]) {
	await copyFile(join(GLUE, f), join(OUT, f));
	await copyFile(join(GLUE, f), join(REPO, 'src', 'wasm', f));
}
const hash = async f => createHash('sha256').update(await readFile(f)).digest('hex');
const bytes = async f => (await readFile(f)).byteLength;
await writeFile(join(REPO, 'photocraft-wasm', 'manifest.json'), JSON.stringify({
	interfaceVersion: 1,
	photocraftRevision: '534b66ceded2fc98b1d10f83562b61fbaa59b93f',
	wasmBindgen: '0.2.130',
	bindingVersion: '0.1.0',
	glue: { file: `wasm/${NAME}.js`, bytes: await bytes(join(OUT, `${NAME}.js`)), sha256: await hash(join(OUT, `${NAME}.js`)) },
	wasm: { file: `${NAME}_bg.wasm`, bytes: await bytes(join(GLUE, `${NAME}_bg.wasm`)), sha256: await hash(join(GLUE, `${NAME}_bg.wasm`)) },
}, null, 2) + '\n');
console.log('WASM build complete; see photocraft-wasm/manifest.json');
