//! Headless wasm-bindgen binding over the real PhotoCraft engine.
//! Interface version 1. Each `Engine::new()` owns a private `TextEngine`; the
//! engine is swapped into the crate-global slot only for the duration of an
//! import, so two Engine handles in one wasm instance have isolated font sets.
//! The binding never touches the network, filesystem or the editor UI.

use std::sync::Mutex;

use wasm_bindgen::prelude::*;

use photocraft_doc::layer_tree::LayerTree;
use photocraft_doc::LayerContent;

pub const INTERFACE_VERSION: u32 = 1;

fn escape(s: &str) -> String {
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn import(bytes: &[u8], eng: &mut photocraft_text::TextEngine) -> Result<photocraft_io::ImportResult, JsValue> {
    // Release the mutex before import: the wasm import path locks shared() itself.
    {
        let shared = photocraft_text::shared();
        let mut guard = shared.lock().unwrap_or_else(|e| e.into_inner());
        std::mem::swap(&mut *guard, eng);
    }
    struct Restore<'a>(&'a mut photocraft_text::TextEngine);
    impl Drop for Restore<'_> {
        fn drop(&mut self) {
            let shared = photocraft_text::shared();
            let mut guard = shared.lock().unwrap_or_else(|e| e.into_inner());
            std::mem::swap(&mut *guard, self.0);
        }
    }
    let restore = Restore(eng);
    let result = photocraft_io::import("render.psd", bytes)
        .map_err(|e| JsValue::from_str(&format!("import: {e}")))?;
    drop(restore);
    Ok(result)
}

/// The unique text layer's `cache.content_bounds()` in temporary-PSD coordinates.
fn text_bounds_with(bytes: &[u8], eng: &mut photocraft_text::TextEngine) -> Result<String, JsValue> {
    let result = import(bytes, eng)?;
    let mut out: Vec<String> = Vec::new();
    collect(&result.document.layers, &mut out);
    Ok(format!("{{\"version\":{},\"warnings\":{},\"text\":[{}]}}",
        INTERFACE_VERSION,
        strings(&result.warnings),
        out.join(",")))
}

fn collect(tree: &LayerTree, out: &mut Vec<String>) {
    fn visit(layers: &[photocraft_doc::Layer], out: &mut Vec<String>) {
        for l in layers {
            if let LayerContent::Text(t) = &l.content {
                let b = t.cache.as_ref().map(|c| c.content_bounds())
                    .map(|r| format!("[{},{},{},{}]", r.x0, r.y0, r.x1, r.y1))
                    .unwrap_or_else(|| "null".into());
                out.push(format!("{{\"name\":{},\"text\":{},\"family\":{},\"bounds\":{}}}",
                    escape(&l.name), escape(&t.text), escape(&t.font_family), b));
            }
            if let LayerContent::Group(g) = &l.content {
                visit(&g.children, out);
            }
        }
    }
    visit(tree, out);
}

fn strings(items: &[String]) -> String {
    format!("[{}]", items.iter().map(|s| escape(s)).collect::<Vec<_>>().join(","))
}

fn render_with(bytes: &[u8], eng: &mut photocraft_text::TextEngine) -> Result<Vec<u8>, JsValue> {
    let result = import(bytes, eng)?;
    if result.warnings.iter().any(|w| w.contains("text") && (w.contains("skipped") || w.contains("missing"))) {
        return Err(JsValue::from_str("import skipped required text redraw"));
    }
    let out = photocraft_io::export(&result.document, "png", &photocraft_io::ExportOptions::default())
        .map_err(|e| JsValue::from_str(&format!("export: {e}")))?;
    Ok(out.bytes)
}

#[wasm_bindgen]
pub struct Engine {
    engine: Mutex<photocraft_text::TextEngine>,
    failed: bool,
}

#[wasm_bindgen]
impl Engine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Engine {
        Engine { engine: Mutex::new(photocraft_text::TextEngine::new()), failed: false }
    }

    pub fn version(&self) -> u32 { INTERFACE_VERSION }

    /// Register one font file; returns the family names it provides.
    pub fn register_font(&mut self, bytes: Vec<u8>) -> String {
        let mut e = self.engine.lock().unwrap_or_else(|e| e.into_inner());
        strings(&e.register_font_data(bytes))
    }

    pub fn has_font(&mut self, family: &str) -> bool {
        let mut e = self.engine.lock().unwrap_or_else(|e| e.into_inner());
        e.has_family(family)
    }

    /// Import + text cache bounds (JSON), no pixels.
    pub fn text_bounds(&mut self, bytes: &[u8]) -> Result<String, JsValue> {
        if self.failed { return Err(JsValue::from_str("engine disabled after a trap")); }
        let mut e = self.engine.lock().unwrap_or_else(|e| e.into_inner());
        text_bounds_with(bytes, &mut e)
    }

    /// Import, composite with the CPU renderer and encode PNG.
    pub fn render_png(&mut self, bytes: &[u8]) -> Result<Vec<u8>, JsValue> {
        if self.failed { return Err(JsValue::from_str("engine disabled after a trap")); }
        let mut e = self.engine.lock().unwrap_or_else(|e| e.into_inner());
        render_with(bytes, &mut e)
    }

    /// Mark this instance unusable (called by JS after a WebAssembly trap).
    pub fn disable(&mut self) { self.failed = true; }
}

#[wasm_bindgen]
pub fn interface_version() -> u32 { INTERFACE_VERSION }
