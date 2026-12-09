// Odstranění pozadí – běží ve Web Workeru, aby stránka nezamrzla.
// Model ORMBG (Apache 2.0), na iPhonu případně MODNet (Apache 2.0), přes Transformers.js (Apache 2.0). Stáhne se jen jednou, pak je v mezipaměti prohlížeče.
import { pipeline, RawImage, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";

env.allowLocalModels = false;
// Úrovně (na iPhonu/iPadu se při pádu stránky příště použije další, viz app.js):
// 0 = ORMBG – nejlepší na cokoli; s WebGPU (fp16), jinak WebAssembly (uint8). Ve WebAssembly si bere ~700 MB, na což iPhone nestačí.
// 1 = MODNet (Apache 2.0) – lehký (~170 MB), dělaný hlavně na lidi; jen pro iPhone, když ORMBG nejde.
const q = new URL(self.location.href).searchParams;
const ios = q.has("ios");
let lvl = +q.get("lvl") || 0, seg = null;

async function load() {
  if (seg) return seg;
  const files = new Map();
  // průběh hlásí knihovna i při čtení z mezipaměti – proto se zvlášť zjistí, jestli už je model uložený
  let net = true;
  const progress_callback = (p) => {
    if (p.status !== "progress" || !p.total) return;
    files.set(p.file, [p.loaded, p.total]);
    let a = 0, b = 0;
    for (const [l, t] of files.values()) { a += l; b += t; }
    postMessage({ type: "progress", loaded: a, total: b, net });
  };
  const cached = async (repo, dtype) => {
    const file = dtype === "fp32" ? "model.onnx" : `model_${dtype}.onnx`;
    try { return (await (await caches.open("transformers-cache")).keys()).some((r) => r.url.includes(repo) && r.url.endsWith(`/onnx/${file}`)); }
    catch { return false; }
  };
  const use = async (level, repo, device, dtype) => {
    postMessage({ type: "trying", lvl: level });
    files.clear(); net = !(await cached(repo, dtype));
    seg = await pipeline("background-removal", repo, { device, dtype, progress_callback });
    postMessage({ type: "device", device, lvl: level });
    return seg;
  };
  if (lvl === 0 && self.navigator?.gpu) {
    try {
      if (await navigator.gpu.requestAdapter()) return await use(0, "onnx-community/ormbg-ONNX", "webgpu", "fp16");
    } catch (e) { console.warn("WebGPU nejde, zkouším WebAssembly", e); }
  }
  if (!ios && lvl === 0) return use(0, "onnx-community/ormbg-ONNX", "wasm", "uint8");
  // MODNet jen ve fp32 – kvantovaná verze (q8) vrací prázdnou masku
  return use(1, "Xenova/modnet", "wasm", "fp32");
}

// když silný model selže (chyba při načtení nebo výpočtu), potichu se přejde na lehčí a fotka se zpracuje znovu
async function run(img) {
  try {
    return await (await load())(img);
  } catch (err) {
    if (lvl >= 1) throw err;
    console.warn("ORMBG selhal, přecházím na lehčí model", err);
    lvl = 1; seg = null;
    return await (await load())(img);
  }
}

self.onmessage = async (e) => {
  const { id, w, h, data } = e.data;
  try {
    await load().catch(() => {});
    postMessage({ type: "working", id });
    // vstup už je zmenšený na nejvýš 1024 px (tak velký obrázek model zpracovává), stačí čisté pixely – bez OffscreenCanvas
    const img = new RawImage(new Uint8ClampedArray(data), w, h, 4);
    let out = await run(img);
    if (Array.isArray(out)) out = out[0];
    // vracíme pixely RGBA, důležitý je alfa kanál (maska)
    const rgba = out.channels === 4 ? out.data : out.rgba().data;
    const buf = rgba.byteOffset === 0 && rgba.byteLength === rgba.buffer.byteLength ? rgba.buffer : rgba.slice().buffer;
    postMessage({ type: "done", id, w: out.width, h: out.height, data: buf }, [buf]);
  } catch (err) {
    postMessage({ type: "error", id, message: String(err?.message || err) });
  }
};
