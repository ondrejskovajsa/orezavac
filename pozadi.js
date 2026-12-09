// Odstranění pozadí – běží ve Web Workeru, aby stránka nezamrzla.
// Model ORMBG (Apache 2.0) přes Transformers.js (Apache 2.0). Stáhne se jen jednou, pak je v mezipaměti prohlížeče.
import { pipeline, RawImage, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";

env.allowLocalModels = false;
// Úrovně (na iPhonu/iPadu se při pádu stránky příště použije další, viz app.js):
// 0 = ORMBG z Hugging Face, vstup 1024 × 1024; s WebGPU (fp16), jinak WebAssembly (uint8). Ve WebAssembly si bere ~600–700 MB.
// 1 = stejný ORMBG upravený na libovolnou velikost vstupu (models/ormbg-dyn), vstup ~120 tisíc pixelů (~130 MB);
//     u menších objektů druhý průchod jen na výřezu kolem objektu (víc detailu při stejné paměti)
// 2 = totéž s ~80 tisíci pixelů – pro zařízení, kterým nestačí ani úroveň 1
// (iPhone 12/13 při ~200 tisících pixelech spadl, při ~120 tisících ne)
const q = new URL(self.location.href).searchParams;
let lvl = +q.get("lvl") || 0, seg = null, segLvl = -1;
const BUDGET = { 1: 120_000, 2: 80_000 };
const DYN = "ormbg-dyn";

async function load() {
  if (seg && (segLvl === lvl || (segLvl > 0 && lvl > 0))) return seg;
  seg = null;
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
    try { return (await (await caches.open("transformers-cache")).keys()).some((r) => r.url.includes(repo) && r.url.endsWith(`/onnx/model_${dtype}.onnx`)); }
    catch { return false; }
  };
  const use = async (level, repo, device, dtype) => {
    postMessage({ type: "trying", lvl: level });
    files.clear(); net = !(await cached(repo, dtype));
    if (repo === DYN) { env.remoteHost = new URL("models/", self.location.href).href; env.remotePathTemplate = "{model}/"; }
    seg = await pipeline("background-removal", repo, { device, dtype, progress_callback });
    segLvl = level;
    postMessage({ type: "device", device, lvl: level });
    return seg;
  };
  if (lvl === 0 && self.navigator?.gpu) {
    try {
      if (await navigator.gpu.requestAdapter()) return await use(0, "onnx-community/ormbg-ONNX", "webgpu", "fp16");
    } catch (e) { console.warn("WebGPU nejde, zkouším WebAssembly", e); }
  }
  if (lvl === 0) return use(0, "onnx-community/ormbg-ONNX", "wasm", "uint8");
  return use(lvl, DYN, "wasm", "uint8");
}

// velikost vstupu pro upravený model: zachová poměr stran, násobky 64 (vnitřní bloky sítě běží na polovině a 5× půlí)
function fitSize(w, h) {
  const k = Math.min(1, Math.sqrt(BUDGET[lvl] / (w * h)));
  const r = (v) => Math.max(64, Math.round((v * k) / 64) * 64);
  return { width: r(w), height: r(h) };
}

// jeden průchod modelem → alfa kanál (0–255) ve velikosti vstupu
async function alphaOf(img) {
  const s = await load();
  if (lvl > 0) s.processor.image_processor.size = fitSize(img.width, img.height);
  let out = await s(img);
  if (Array.isArray(out)) out = out[0];
  const d = out.channels === 4 ? out.data : out.rgba().data, n = out.width * out.height, a = new Uint8Array(n);
  for (let i = 0; i < n; i++) a[i] = d[i * 4 + 3];
  return a;
}
function crop(img, x0, y0, w, h) {
  const src = img.data, W = img.width, out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) out.set(src.subarray(((y0 + y) * W + x0) * 4, ((y0 + y) * W + x0 + w) * 4), y * w * 4);
  return new RawImage(out, w, h, 4);
}
// Úspornější úrovně: malý vstup dává méně detailu, proto druhý průchod jen na výřezu kolem objektu
// (objekt pak dostane víc pixelů při stejné paměti). Výřez obsahuje celý objekt s okrajem, takže model ho pozná stejně.
// (Dělení na dlaždice jsem zkoušel – model na kousku objektu nepozná, co je popředí, a masku rozbije.)
async function refined(img, step) {
  const W = img.width, H = img.height;
  const A = await alphaOf(img);
  // při malém vstupu bývá maska malého objektu jen slabá, proto práh podle nejsilnějšího místa
  let mx = 0; for (let i = 0; i < W * H; i++) if (A[i] > mx) mx = A[i];
  const thr = Math.max(24, mx * 0.35);
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (A[y * W + x] > thr) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return A;
  const px = Math.round((x1 - x0 + 1) * 0.1) + 8, py = Math.round((y1 - y0 + 1) * 0.1) + 8;
  x0 = Math.max(0, x0 - px); y0 = Math.max(0, y0 - py); x1 = Math.min(W - 1, x1 + px); y1 = Math.min(H - 1, y1 + py);
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  // přiblížení má smysl, jen když je objekt výrazně menší než fotka a výřez je větší než vstup modelu
  if (cw * ch > 0.7 * W * H || cw * ch <= BUDGET[lvl]) return A;
  step(2, 2);
  const a1 = await alphaOf(crop(img, x0, y0, cw, ch));
  const out = new Uint8Array(W * H);
  for (let y = 0; y < ch; y++) out.set(a1.subarray(y * cw, y * cw + cw), (y0 + y) * W + x0);
  return out;
}

// když model selže (chyba při načtení nebo výpočtu), potichu se přejde na úspornější úroveň a fotka se zpracuje znovu
async function run(img, step) {
  for (;;) {
    try {
      if (lvl === 0) return await alphaOf(img);
      return await refined(img, step);
    } catch (err) {
      if (lvl >= 2) throw err;
      console.warn(`úroveň ${lvl} selhala, zkouším úspornější`, err);
      lvl++; seg = null;
    }
  }
}

self.onmessage = async (e) => {
  const { id, w, h, data } = e.data;
  try {
    await load().catch(() => {});
    postMessage({ type: "working", id });
    // vstup už je zmenšený na nejvýš 1024 px (tak velký obrázek model zpracovává), stačí čisté pixely – bez OffscreenCanvas
    const img = new RawImage(new Uint8ClampedArray(data), w, h, 4);
    const A = await run(img, (k, n) => postMessage({ type: "step", id, k, n }));
    // vracíme pixely RGBA, důležitý je jen alfa kanál (maska)
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) rgba[i * 4 + 3] = A[i];
    const buf = rgba.buffer;
    const out = { width: w, height: h };
    postMessage({ type: "done", id, w: out.width, h: out.height, data: buf }, [buf]);
  } catch (err) {
    postMessage({ type: "error", id, message: String(err?.message || err) });
  }
};
