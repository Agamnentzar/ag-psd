// Produce an offline file that also works when opened via file://.
import { writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import browserify from 'browserify';

const dir = process.env.PHOTOCRAFT_VERIFY_DIR || fileURLToPath(new URL('../../results/wasm-binary-patch/', import.meta.url));
const output = join(dir, 'PhotoCraft-WASM.html');
const require = createRequire(import.meta.url);
const bundle = browserify();
for (const name of ['ag-psd', 'ag-psd/photocraft-wasm']) {
	bundle.require(require.resolve(name), { expose: name });
}
const js = await new Promise((resolve, reject) =>
	bundle.bundle((error, bytes) => error ? reject(error) : resolve(bytes.toString('utf8'))));
await mkdir(dir, { recursive: true });
const html = `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; img-src blob:; style-src 'unsafe-inline'">
<title>PhotoCraft · WASM 渲染验证</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f3f4f7;color:#20262d;font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif}
main{max-width:990px;margin:7vh auto;padding:0 24px}
header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:24px}
header span{font-weight:650;letter-spacing:.04em;color:#006552}
h1{font-size:25px;margin:0}
section{display:grid;grid-template-columns:minmax(0,340px) 1fr;border:1px solid #dce0e5;border-radius:14px;overflow:hidden;background:white}
form{padding:26px}
label{display:block;font-weight:600}
input{display:block;width:100%;margin:8px 0 22px}
input::file-selector-button,button,a{border:0;cursor:pointer;display:inline-block;font:inherit;padding:9px 14px;border-radius:7px;background:#eef0f4;color:inherit;text-decoration:none}
input::file-selector-button{margin-right:10px}
button{background:#006552;color:white;width:100%;font-weight:600}
button:disabled{opacity:.5;cursor:default}
output,small{display:block;margin-top:16px;overflow-wrap:anywhere;font-size:13px;color:#58626d}
output[data-error]{color:#ac281c}
figure{position:relative;min-height:390px;display:grid;place-items:center;margin:0;background:repeating-conic-gradient(#e8ebef 0 25%,#f7f8fa 0 50%) 0 0/24px 24px}
figure span{padding:8px 14px;border-radius:6px;background:#ffffffed;color:#626b76}
img{display:block;max-width:100%;max-height:68vh;object-fit:contain}
a{margin-top:14px;background:#e3f3ee;color:#005c49}
[hidden]{display:none}
@media(max-width:730px){section{grid-template-columns:1fr}main{margin-top:22px}figure{min-height:280px}}
</style>
<main>
<header><h1>PhotoCraft 渲染验证</h1><span>WASM · 本地运行</span></header>
<section>
<form>
<label>Lite 或 Web 模块<input id="wasm" type="file" accept=".wasm" required></label>
<label>PSD 文件<input id="psd" type="file" accept=".psd" required></label>
<button>渲染 PNG</button>
<output role="status">请选择可信的 PhotoCraft Lite 或 Web WASM 和 PSD。</output>
<a hidden download>下载 PNG</a>
</form>
<figure><span>PNG 预览</span><img hidden alt="渲染结果"></figure>
</section>
<small>文件在本机处理，原文件保持不变。选择 ag-psd-photocraft_bg.wasm 或 photocraft-web_bg.wasm 即可，无需额外的 JS 文件。启动用的 boot.wasm 无法渲染。</small>
</main>
<script>${js.replace(/<\/script/gi, '<\\/script')}</script>
<script>
const { readPsd } = require('ag-psd');
const { createPhotoCraftRenderer } = require('ag-psd/photocraft-wasm');
const form = document.querySelector('form');
const wasmFile = document.querySelector('#wasm');
const psdFile = document.querySelector('#psd');
const status = document.querySelector('output');
const image = document.querySelector('img');
const link = document.querySelector('a');
const hint = document.querySelector('figure span');
let renderer;
function reset() {
	if (link.hasAttribute('href')) URL.revokeObjectURL(link.href);
	link.removeAttribute('href');
	image.removeAttribute('src');
	link.hidden = image.hidden = true;
	hint.hidden = false;
	status.removeAttribute('data-error');
	status.textContent = '选择文件后点击渲染。';
}
form.onchange = event => {
	if (event.target === wasmFile) renderer = undefined;
	reset();
};
form.onsubmit = async event => {
	event.preventDefault();
	reset();
	const psd = psdFile.files[0];
	const wasm = wasmFile.files[0];
	for (const field of form.querySelectorAll('input,button')) field.disabled = true;
	try {
		status.textContent = '正在定位渲染接口…';
		renderer ??= await createPhotoCraftRenderer({ wasm: new Uint8Array(await wasm.arrayBuffer()) });
		status.textContent = '正在渲染…';
		const start = performance.now();
		const doc = readPsd(await psd.arrayBuffer(), { useImageData: true, skipThumbnail: true, trackChanges: true });
		const png = await renderer.render(doc);
		const ms = Math.round(performance.now() - start);
		image.src = link.href = URL.createObjectURL(new Blob([png], { type: 'image/png' }));
		await image.decode();
		link.download = psd.name.replace(/\\.psd$/i, '') + '.png';
		status.textContent = [image.naturalWidth + ' × ' + image.naturalHeight, ms + ' ms'].join(' · ');
		link.hidden = image.hidden = false;
		hint.hidden = true;
	} catch (e) {
		reset();
		status.dataset.error = '';
		status.textContent = '渲染失败。' + e.message;
	} finally {
		for (const field of form.querySelectorAll('input,button')) field.disabled = false;
	}
};
</script>
</html>`;
await writeFile(output, html, 'utf8');
console.log(output);
