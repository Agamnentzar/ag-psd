import { cursor, find, leb, unique, unsupported, type WasmFunction } from './wasmPatch';
import type { WebInstance } from './wasmRuntime';

// Positive i32.const uses signed LEB, unlike a call index.
function constant(value: number) {
	const bytes = leb(value);
	if (bytes[bytes.length - 1] & 64) {
		bytes[bytes.length - 1] |= 128;
		bytes.push(0);
	}
	return [0x41, ...bytes];
}

/** Address of the length-prefixed diagnostic inside served_fonts::install. */
function warningAddress(bytes: Uint8Array) {
	const c = cursor(bytes, 8);
	const addresses: number[] = [];
	const warning = Array.from(new TextEncoder().encode('a served font file listed as'));
	while (c.at < bytes.length) {
		const id = c.byte();
		const section = c.take(c.num());
		if (id !== 11) continue;
		const d = cursor(section);
		for (let i = d.num(); i; i--) {
			const mode = d.num();
			if (mode !== 0 && !(mode === 2 && d.num() === 0)) throw unsupported('font data segment layout');
			if (d.byte() !== 0x41) throw unsupported('font data offset');
			const base = d.num();
			if (d.byte() !== 0x0b) throw unsupported('font data expression');
			const data = d.take(d.num());
			for (let pos = find(data, warning); pos >= 0; pos = find(data, warning, pos + 1)) {
				addresses.push(base + pos - 1);
			}
		}
	}
	return unique(addresses, 'served font installer warning');
}

// Candidate opcodes can also occur inside immediates. Require the target
// signature, body and neighboring instructions to agree at each call site.
function callsBefore(functions: WasmFunction[], body: Uint8Array, end: number) {
	const calls: { at: number; end: number; fn: WasmFunction }[] = [];
	for (let at = body.indexOf(0x10); at >= 0 && at < end; at = body.indexOf(0x10, at + 1)) {
		const r = cursor(body, at + 1);
		try {
			const fn = functions[r.num()];
			if (fn) calls.push({ at, end: r.at, fn });
		} catch { /* not the start of an instruction */ }
	}
	return calls;
}

/** Link the installer's actual FontDb argument to its one-time initializer. */
function locateShared(functions: WasmFunction[], body: Uint8Array, register: number) {
	const matches = [];
	for (const { fn, end } of callsBefore(functions, body, register)) {
		// Getter form: call init, return the mutex address. The installer
		// locks it and stores mutex + 936 in the local passed to register_blob.
		if (fn.returnsI32 === 0 && fn.b.length < 32 && fn.b[0] === 0 && fn.b[1] === 0x10 && body[end] === 0x10) {
			const r = cursor(fn.b, 2);
			const init = functions[r.num()];
			if (init?.args !== 0 || r.byte() !== 0x41) continue;
			const mutex = r.num();
			if (r.byte() !== 0x0b || r.at !== fn.b.length || body[register - 4] !== 0x20 || body[register - 2] !== 0x20) continue;
			const dbLocal = body[register - 3];
			if (find(body.subarray(end, end + 100), [...constant(936), 0x6a, 0x21, dbLocal]) < 0 ||
				find(init.b, constant(mutex)) < 0 || !copiesMutex(init.b, mutex, 1616)) continue;
			matches.push({ id: fn.id, mutex, offset: 936, getter: true });
		}
		// Inlined form: call init, pass the static mutex address to lock,
		// then pass mutex + 8 as an immediate to register_blob.
		if (fn.args === 0 && body[end] === 0x41 && register - end < 400) {
			const r = cursor(body, end + 1);
			const mutex = r.num();
			if (r.byte() !== 0x10 || functions[r.num()]?.returnsI32 !== 1 || r.byte() !== 0x1a) continue;
			const arg = find(body.subarray(register - 18, register), constant(mutex + 8));
			if (arg < 0 || find(fn.b, constant(mutex)) < 0 || !copiesMutex(fn.b, mutex, 1712)) continue;
			matches.push({ id: fn.id, mutex, offset: 8, getter: false });
		}
	}
	return unique(matches, 'shared text engine');
}

// Both compiler shapes copy a Mutex<TextEngine> then mark its Once as complete.
function copiesMutex(body: Uint8Array, address: number, size: number) {
	return find(body, [...constant(size), 0xfc, 0x0a, 0, 0, ...constant(address + size), 0x41, 3, 0x3a, 0, 0]) >= 0;
}

export function locateFonts(functions: WasmFunction[], bytes: Uint8Array) {
	const anchor = constant(warningAddress(bytes));
	const caller = unique(functions.filter(f => f.args === 2 && find(f.b, anchor) >= 0), 'served font installer');
	const warning = find(caller.b, anchor);
	const calls = callsBefore(functions, caller.b, warning).filter(c => c.at >= warning - 400);
	// FontDb::register_blob checks the 256 MiB limit. Arc::new initializes
	// strong and weak counts together with a single i64.store of (1, 1).
	const register = unique(calls.filter(c => c.fn.args === 3 &&
		find(c.fn.b, [...constant(256 * 1024 * 1024), 0x4b]) >= 0), 'font registration call');
	const arc = unique(calls.filter(c => c.at < register.at && c.fn.returnsI32 === 1 &&
		find(c.fn.b, [0x42, 0x81, 0x80, 0x80, 0x80, 0x10, 0x37]) >= 0), 'font Arc constructor');
	const shared = locateShared(functions, caller.b, register.at);
	// Between the two calls the installer increments a static i64, then
	// stores the Blob vtable immediately after the Arc pointer.
	const segment = caller.b.subarray(arc.end, register.at);
	const r = cursor(segment);
	if (r.byte() !== 0x21) throw unsupported('font Arc local');
	const local = r.num();
	if (r.byte() !== 0x41) throw unsupported('font Blob generation');
	const generation = r.num();
	if (r.byte() !== 0x41 || r.num() !== generation || r.byte() !== 0x29 || r.num() !== 3 || r.num() !== 0 ||
		r.byte() !== 0x22) throw unsupported('font Blob generation load');
	const serial = r.num();
	const increment = [0x42, 1, 0x7c, 0x37, 3, 0, 0x20];
	if (find(segment, increment, r.at) !== r.at) throw unsupported('font Blob generation increment');
	r.take(increment.length);
	const base = r.num();
	if (r.byte() !== 0x41) throw unsupported('font Blob vtable');
	const vtable = r.num();
	if (r.byte() !== 0x36 || r.num() !== 2) throw unsupported('font Blob vtable store');
	const offset = r.num() - 4;
	const fields = [0x20, ...leb(base), 0x20, ...leb(local), 0x36, 2, ...leb(offset),
		0x20, ...leb(base), 0x20, ...leb(serial), 0x37, 3, ...leb(offset + 8)];
	if (offset < 0 || find(segment, fields, r.at) !== r.at) throw unsupported('font Blob fields');
	return {
		exports: { pcShared: shared.id, pcRegisterFont: register.fn.id, pcFontArc: arc.fn.id },
		shared, vtable, generation,
	};
}

export type FontLayout = ReturnType<typeof locateFonts>;

export function fontDatabase(w: WebInstance, layout: FontLayout) {
	const { shared, generation, vtable } = layout;
	const result = w.call('pcShared');
	const limit = w.memory.buffer.byteLength;
	if ((shared.getter && result !== shared.mutex) || !shared.mutex || shared.mutex + shared.offset >= limit ||
		!vtable || vtable + 16 > limit || !generation || generation + 8 > limit) throw unsupported('font pointers');
	return shared.mutex + shared.offset;
}

/** Register one font in a newly instantiated app module before PSD import. */
export function registerFont(w: WebInstance, layout: FontLayout, fontDb: number, data: Uint8Array): void {
	// Vec<u8> and Vec<String> in this ABI are (capacity, pointer, length).
	const memory = w.memory;
	const vector = w.slot(12);
	const ptr = w.store(data);
	let view = new DataView(memory.buffer);
	view.setUint32(vector, data.length, true);
	view.setUint32(vector + 4, ptr, true);
	view.setUint32(vector + 8, data.length, true);
	const arc = w.call('pcFontArc', vector);
	if (!arc) throw unsupported('font Arc allocation');
	const blob = w.slot(16), output = w.slot(24);
	view = new DataView(memory.buffer);
	view.setUint32(blob, arc, true);
	view.setUint32(blob + 4, layout.vtable, true);
	const generation = view.getBigUint64(layout.generation, true);
	view.setBigUint64(layout.generation, generation + BigInt(1), true);
	view.setBigUint64(blob + 8, generation, true);
	w.call('pcRegisterFont', output, fontDb, blob);
	w.checkLayout();
	view = new DataView(memory.buffer);
	const capacity = view.getUint32(output, true);
	const resultPtr = view.getUint32(output + 4, true);
	const count = view.getUint32(output + 8, true);
	if (!count) throw new Error('PhotoCraft registered no font families');
	if (!resultPtr || count > capacity || count > 1024 || resultPtr + capacity * 12 > view.byteLength) {
		throw unsupported('font family vector layout');
	}
	const decoder = new TextDecoder('utf-8', { fatal: true });
	for (let i = 0; i < count; i++) {
		const item = resultPtr + i * 12;
		const start = view.getUint32(item + 4, true), length = view.getUint32(item + 8, true);
		const cap = view.getUint32(item, true);
		if (!start || !length || length > cap || length > 4096 || start + cap > view.byteLength ||
			!decoder.decode(new Uint8Array(memory.buffer, start, length)).trim()) throw unsupported('font family string layout');
	}
}
