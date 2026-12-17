// PhotoCraft's private Rust ABI is compiler-dependent. Identify the linked
// callers in this module and only extend its export section. Never run start.
export interface WasmFunction {
	id: number;
	/** Number of i32 parameters for a void function, -1 for other signatures. */
	args: number;
	/** Number of i32 parameters for an i32-returning function, or -1. */
	returnsI32: number;
	b: Uint8Array;
}

interface Section {
	offset: number;
	end: number;
	body: Uint8Array;
}

export function unsupported(what: string): Error {
	return new Error('Unsupported PhotoCraft web build: ' + what);
}

export function leb(value: number) {
	const out = [];
	do {
		const byte = value & 127;
		value >>>= 7;
		out.push(value ? byte | 128 : byte);
	} while (value);
	return out;
}

export function cursor(bytes: Uint8Array, at = 0) {
	return {
		get at() { return at; },
		byte() {
			if (at >= bytes.length) throw unsupported('truncated section');
			return bytes[at++];
		},
		num() {
			let n = 0;
			for (let shift = 0; shift <= 28; shift += 7) {
				const b = this.byte();
				if (shift === 28 && b > 15) throw unsupported('invalid u32');
				n |= (b & 127) << shift;
				if (b < 128) return n >>> 0;
			}
			throw unsupported('invalid LEB128');
		},
		take(size: number) {
			if (size > bytes.length - at) throw unsupported('section length');
			at += size;
			return bytes.subarray(at - size, at);
		},
	};
}

function readSections(bytes: Uint8Array) {
	if (find(bytes.subarray(0, 8), [0, 97, 115, 109, 1, 0, 0, 0]) !== 0) throw unsupported('expected a WASM v1 module');
	const c = cursor(bytes, 8);
	const sections = new Map<number, Section>();
	while (c.at < bytes.length) {
		const offset = c.at;
		const id = c.byte();
		const body = c.take(c.num());
		if (id === 0) continue; // multiple custom sections are legal
		if (sections.has(id)) throw unsupported('duplicate section');
		sections.set(id, { offset, end: c.at, body });
	}
	if (![1, 2, 3, 7, 10].every(id => sections.has(id)) || sections.has(8)) {
		throw unsupported('expected functions and no automatic start');
	}
	return sections;
}

/** Inspect only the export table. Do not compile a full web module just to identify it. */
export function isLiteModule(bytes: Uint8Array): boolean {
	const exports = cursor(readSections(bytes).get(7)!.body);
	const decoder = new TextDecoder();
	for (let n = exports.num(); n; n--) {
		const name = exports.take(exports.num());
		const kind = exports.byte();
		exports.num();
		if (kind === 0 && decoder.decode(name) === 'engine_render_png') return true;
	}
	return false;
}

function indexModule(bytes: Uint8Array) {
	const sections = readSections(bytes);
	// Read the import count here so we never have to compile the original.
	const imports = cursor(sections.get(2)!.body);
	const imported = imports.num();
	for (let i = 0; i < imported; i++) {
		imports.take(imports.num()); // module
		imports.take(imports.num()); // name
		if (imports.byte() !== 0) throw unsupported('non-function import');
		imports.num(); // type
	}
	const types = cursor(sections.get(1)!.body);
	const signatures = [];
	for (let n = types.num(); n; n--) {
		if (types.byte() !== 0x60) throw unsupported('function types');
		const args = types.take(types.num());
		const results = types.take(types.num());
		const arity = args.every(t => t === 0x7f) ? args.length : -1;
		signatures.push({
			args: !results.length ? arity : -1,
			returnsI32: results.length === 1 && results[0] === 0x7f ? arity : -1,
		});
	}
	const declarations = cursor(sections.get(3)!.body);
	const code = cursor(sections.get(10)!.body);
	const count = code.num();
	if (count !== declarations.num()) throw unsupported('code length');
	const functions: WasmFunction[] = [];
	for (let i = 0; i < count; i++) {
		const id = imported + i;
		const sig = signatures[declarations.num()];
		if (!sig) throw unsupported('function signature');
		functions[id] = { id, args: sig.args, returnsI32: sig.returnsI32, b: code.take(code.num()) };
	}
	return { functions, section: sections.get(7)! };
}

export function find(bytes: Uint8Array, pattern: readonly number[], start = 0) {
	for (let i = bytes.indexOf(pattern[0], start); i >= 0 && i <= bytes.length - pattern.length;
		i = bytes.indexOf(pattern[0], i + 1)) {
		if (pattern.every((v, j) => bytes[i + j] === v)) return i;
	}
	return -1;
}

export function unique<T>(matches: T[], purpose: string): T {
	if (matches.length !== 1) throw unsupported(purpose + ' (' + matches.length + ' matches)');
	return matches[0];
}

// Match the two callers of import_with_options_and_interrupt. One supplies
// default import options (max_group_depth = 100), the other Interrupt::NONE.
// Their shared call target ties the constant to this binary's own static data.
function locateImport(functions: WasmFunction[]) {
	const six = functions.filter(f => f.args === 6);
	const prefix = [0x20, 0, 0x20, 1, 0x20, 2, 0x20, 3, 0x20, 4];
	const matches = [];
	for (const f of six) {
		if (f.b.length > 192) continue;
		let builder = f;
		// Before wasm-opt the group depth is passed as a seventh argument
		// to a helper. After inlining it is a constant in the options struct.
		const wrapper = [0, ...prefix, 0x41, 0xe4, 0, 0x20, 5, 0x10];
		if (find(f.b, wrapper) === 0) {
			builder = functions[cursor(f.b, wrapper.length).num()];
			if (builder?.args !== 7 || builder.b.length > 192) continue;
		} else if (find(f.b, [0x41, 0xe4, 0, 0x36]) < 0) continue;
		const params = find(builder.b, [...prefix, 0x20, builder.args]);
		if (params < 0) continue;
		const call = find(builder.b, [0x20, builder.args - 1, 0x10], params + prefix.length);
		if (call < 0) continue;
		const target = cursor(builder.b, call + 3).num();
		if (functions[target]?.args !== 7) continue;
		for (const other of six) {
			if (other.b.length > 35 || find(other.b, [0, ...prefix, 0x20, 5, 0x41]) !== 0) continue;
			const reader = cursor(other.b, 14);
			const interrupt = reader.num();
			if (reader.byte() === 0x10 && reader.num() === target && reader.byte() === 0x0b) {
				matches.push({ load: f.id, interrupt });
			}
		}
	}
	return unique(matches, 'PSD import and interrupt');
}

// Find the web Services.export closure. It passes (doc, path.ptr, path.len)
// from locals 2..4, then an options pointer, to photocraft_io::export.
// io_options() is inlined in some releases. In both shapes check its link
// to the same ExportOptions::default initializer before accepting a match.
function locateExport(functions: WasmFunction[]) {
	// Packed option defaults. Match the stores in the outer object so this
	// works both with and without the nested image codec initializer inlined.
	const defaults = functions.filter(f => f.args === 1 && f.b.length < 256 && (
		(find(f.b, [0x41, 0x82, 4, 0x3b]) >= 0 && find(f.b, [0x41, 0x81, 0x82, 4, 0x36]) >= 0) ||
		(find(f.b, [0x41, 0x82, 0x80, 0x88, 0x78, 0x36]) >= 0 &&
			find(f.b, [0x42, 0x80, 0x80, 0x84, 0x88, 0x90, 0x20, 0x37]) >= 0)));
	const init = unique(defaults, 'export defaults').id;
	const initCall = [0x10, ...leb(init)];
	const builders = functions.filter(f => f.args === 2 && f.b.length < 1200 &&
		find(f.b.subarray(0, 48), initCall) >= 0).map(f => [0x10, ...leb(f.id)]);
	const matches = [];
	for (const f of functions) {
		if (f?.args !== 6 || f.b.length > 1200) continue;
		const head = f.b.subarray(0, 48);
		if (find(head, initCall) < 0 && !builders.some(call => find(head, call) >= 0)) continue;
		const pos = find(f.b, [0x20, 2, 0x20, 3, 0x20, 4, 0x20]);
		if (pos < 0) continue;
		const r = cursor(f.b, pos + 7);
		r.num(); // local holding the options or the stack base
		let op = r.byte();
		if (op === 0x41) {
			r.num(); // stack offset
			if (r.byte() !== 0x6a) continue;
			op = r.byte();
		}
		if (op !== 0x10) continue;
		const save = r.num();
		if (functions[save]?.args !== 5) continue;
		const after = f.b.subarray(r.at, r.at + 48);
		// Success discriminant of Result<ExportResult, IoError>.
		const compares = (value: number) => [0x51, 0x52].some(op => find(after, [0x42, value, op]) >= 0);
		if (compares(0x7f)) matches.push({ save, init, tag: -1 });
		if (compares(19)) matches.push({ save, init, tag: 19 });
	}
	return unique(matches, 'PNG export service');
}

function addExports(bytes: Uint8Array, section: Section, functions: Record<string, number>) {
	const c = cursor(section.body);
	const count = c.num();
	const encoder = new TextEncoder();
	const fields: number[] = [];
	for (const name of Object.keys(functions)) {
		const label = encoder.encode(name);
		fields.push(...leb(label.length), ...label, 0, ...leb(functions[name]));
	}
	const countBytes = leb(count + Object.keys(functions).length);
	const original = section.body.subarray(c.at);
	const header = [7, ...leb(countBytes.length + original.length + fields.length), ...countBytes];
	const length = header.length + original.length + fields.length;
	const result = new Uint8Array(bytes.length - (section.end - section.offset) + length);
	result.set(bytes.subarray(0, section.offset));
	result.set(header, section.offset);
	result.set(original, section.offset + header.length);
	result.set(fields, section.offset + header.length + original.length);
	result.set(bytes.subarray(section.end), section.offset + length);
	return result;
}

/** Synchronous discovery and snapshot. No view of the caller's buffer escapes. */
export function patchWebModule(bytes: Uint8Array, extra?: (functions: WasmFunction[]) => Record<string, number>) {
	const { functions, section } = indexModule(bytes);
	const { load, interrupt } = locateImport(functions);
	const { save, init, tag } = locateExport(functions);
	const patched = addExports(bytes, section, { pcLoad: load, pcSave: save, pcDefaults: init, ...extra?.(functions) });
	return { patched, interrupt, tag };
}
