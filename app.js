// Ořezávač – odstranění pozadí a fotky na přesné rozměry pro web a sociální sítě. Vše běží v prohlížeči.
"use strict";

const $ = (s) => document.querySelector(s);
const PRESETS = [
  { id: "ig", name: "Instagram čtverec", w: 1080, h: 1080 },
  { id: "ig45", name: "Instagram na výšku", w: 1080, h: 1350 },
  { id: "story", name: "Story / Reels", w: 1080, h: 1920 },
  { id: "og", name: "Náhled odkazu (OG)", w: 1200, h: 630 },
  { id: "x", name: "X / Twitter příspěvek", w: 1600, h: 900 },
  { id: "fb", name: "Facebook titulní", w: 1640, h: 624 },
  { id: "li", name: "LinkedIn banner", w: 1584, h: 396 },
  { id: "yt", name: "YouTube náhled", w: 1280, h: 720 },
  { id: "hero", name: "Web – hlavní obrázek", w: 1920, h: 1080 },
  { id: "custom", name: "Vlastní rozměr", w: 0, h: 0 },
  { id: "max", name: "Bez ořezu", w: 0, h: 0 },
];
// iPhone/iPad: Safari nedovolí canvas nad 16,7 Mpx a stránce dá málo paměti – při přetížení ji shodí („Tuto stránku nelze otevřít“).
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const MAX = IOS ? 10 : 20; // víc fotek najednou: každá zabírá v paměti plné rozlišení
const MAX_SIDE = IOS ? 4096 : Infinity; // na iOS se fotka při načtení zmenší (4096 × 3072 ≈ 12,6 Mpx)
// malý náhled do lišty (plná fotka v <img> by se na iPhonu znovu dekódovala v plném rozlišení)
function thumbUrl(bmp) {
  const k = Math.min(1, 240 / Math.max(bmp.width, bmp.height)), c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob((b) => r(URL.createObjectURL(b)), "image/jpeg", 0.8));
}
// zmenší bitmapu přes canvas (Safari u createImageBitmap nepodporuje spolehlivě resizeWidth)
function scaleBitmap(bmp, max) {
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  if (k >= 1) return Promise.resolve(bmp);
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(bmp, 0, 0, c.width, c.height);
  return createImageBitmap(c).finally(() => { c.width = c.height = 0; });
}
const EXT = { "image/webp": "webp", "image/avif": "avif", "image/jpeg": "jpg", "image/png": "png" };
const S = { items: [], cur: -1, preset: PRESETS.find((p) => p.id === "max"), fit: "cover", fmt: "image/png", quality: 0.82, avif: false, cutout: true, peek: false };

// Stopa pro případ pádu: Safari při nedostatku paměti stránku shodí bez chyby v konzoli.
// Před každým náročným krokem se zapíše, co se děje; když stránka spadne, ukáže se to při dalším otevření.
const KROK = "orezavac-krok";
const krok = (t) => { try { t ? localStorage.setItem(KROK, t) : localStorage.removeItem(KROK); } catch {} };
// iPhone/iPad: plný model (vstup 1024 px, ~600–700 MB) se do paměti nevejde a pád stránky nejde zachytit ani skrýt,
// proto iPhone používá stejný model se zmenšeným vstupem (viz pozadi.js). Když stránka přesto spadne, příště jde úsporněji.
// 1 = vstup ~120 tisíc pixelů (+ přiblížení na objekt), 2 = ~80 tisíc pixelů, 3 = bez automatiky, jen štětec
const UROVEN = "orezavac-ios-uroven-v3", KROK_LVL = "orezavac-krok-uroven";
let iosLvl = 0;
try {
  // úrovně ze starších verzí už neplatí (jiné modely a velikosti)
  localStorage.removeItem("orezavac-ios-uroven"); localStorage.removeItem("orezavac-ios-uroven-v2");
  iosLvl = IOS ? Math.min(3, Math.max(1, +localStorage.getItem(UROVEN) || 0)) : 0;
  const k = localStorage.getItem(KROK);
  if (k) {
    krok("");
    let msg = `Minule stránka spadla při kroku: ${k}. Zkuste menší fotku.`;
    if (IOS && k !== "načtení fotky") {
      iosLvl = Math.min(3, Math.max(iosLvl, (+localStorage.getItem(KROK_LVL) || 1) + 1));
      localStorage.setItem(UROVEN, iosLvl);
      msg = iosLvl < 3
        ? "Minule na tomto zařízení došla paměť, teď se pozadí odstraní v úspornějším režimu."
        : "Na tomto zařízení na automatické odstranění pozadí nestačí paměť. Pozadí smažte ručně štětcem (Guma).";
    }
    setTimeout(() => toast(msg, 8000), 600);
  }
} catch {}

// ---------- načítání ----------
const fileIn = $("#file"), drop = $("#drop");
async function addFiles(files) {
  let imgs = [...files].filter((f) => f.type.startsWith("image/"));
  if (!imgs.length) return toast("Žádný z vybraných souborů není obrázek.");
  const room = MAX - S.items.length;
  if (room <= 0) return toast(`Najednou jde nejvýš ${MAX} fotek. Nejdřív nějaké uložte a odeberte.`);
  if (imgs.length > room) { toast(`Najednou jde nejvýš ${MAX} fotek, přidal jsem prvních ${room}.`); imgs = imgs.slice(0, room); }
  for (const f of imgs) {
    try {
      krok("načtení fotky");
      const raw = await createImageBitmap(f, { imageOrientation: "from-image" });
      const bmp = await scaleBitmap(raw, MAX_SIDE);
      if (bmp !== raw) raw.close();
      krok("");
      S.items.push({ file: f, bmp, url: await thumbUrl(bmp), zoom: 1, cx: bmp.width / 2, cy: bmp.height / 2, outSize: 0, mask: null, ver: 0, cutState: "none" });
    } catch { toast(`Soubor ${f.name} se nepodařilo otevřít.`); }
  }
  if (S.cur < 0 && S.items.length) S.cur = 0;
  $("#drop").hidden = S.items.length > 0; $("#editor").hidden = !S.items.length;
  renderThumbs(); select(S.cur); queueCuts();
}
fileIn.addEventListener("change", () => { addFiles(fileIn.files); fileIn.value = ""; });
$("#more").addEventListener("click", () => fileIn.click());
for (const t of ["dragenter", "dragover"]) addEventListener(t, (e) => { e.preventDefault(); document.body.classList.add("over"); });
for (const t of ["dragleave", "drop"]) addEventListener(t, (e) => { e.preventDefault(); if (t === "drop" || !e.relatedTarget) document.body.classList.remove("over"); });
addEventListener("drop", (e) => addFiles(e.dataTransfer.files));
document.addEventListener("paste", (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length) addFiles(f); });

function renderThumbs() {
  const box = $("#thumbs"); box.innerHTML = "";
  S.items.forEach((it, i) => {
    const b = document.createElement("div");
    b.className = "thumb" + (i === S.cur ? " on" : "") + (S.cutout ? (it.mask ? " cut" : " wait") : ""); b.tabIndex = 0; b.title = it.file.name;
    b.innerHTML = `<img src="${it.url}" alt=""><button class="x" type="button" aria-label="Odebrat">×</button>`;
    b.addEventListener("click", () => select(i));
    b.addEventListener("keydown", (e) => { if (e.key === "Enter") select(i); });
    b.querySelector(".x").addEventListener("click", (e) => { e.stopPropagation(); remove(i); });
    box.appendChild(b);
  });
  $("#dlAll").disabled = !S.items.length; $("#dl").disabled = !S.items.length;
  $("#dlAll").textContent = S.items.length > 1 ? `Stáhnout vše (ZIP, ${S.items.length})` : "Stáhnout vše (ZIP)";
  showBatch();
}
function remove(i) {
  const it = S.items.splice(i, 1)[0]; it.maskBase?.close?.(); it.bmp.close?.(); it.mask = null; it.cutState = "removed"; if (C.it === it) C.it = null; URL.revokeObjectURL(it.url);
  if (S.cur >= S.items.length) S.cur = S.items.length - 1;
  $("#drop").hidden = S.items.length > 0; $("#editor").hidden = !S.items.length;
  renderThumbs(); if (S.items.length) select(S.cur);
}
function select(i) { S.cur = i; renderThumbs(); const it = S.items[i]; $("#zoom").value = it.zoom; draw(); estimate(); showCutStatus(); }

// ---------- geometrie výřezu ----------
function outSize(it) {
  const p = S.preset;
  if (p.id === "max") {
    const m = Math.max(16, +$("#maxSide").value || 1920), k = Math.min(1, m / Math.max(it.bmp.width, it.bmp.height));
    return [Math.round(it.bmp.width * k), Math.round(it.bmp.height * k)];
  }
  if (p.id === "custom") return [clampInt($("#cw").value), clampInt($("#ch").value)];
  return [p.w, p.h];
}
const clampInt = (v) => Math.min(8000, Math.max(16, Math.round(+v || 16)));
// měřítko (výstupní px na px fotky) a střed výřezu omezený na fotku
// preview = true: u „Bez ořezu“ jde náhled přiblížit (kvůli štětci), výsledek je ale vždy celá fotka
function layout(it, W, H, preview = false) {
  const iw = it.bmp.width, ih = it.bmp.height;
  if (S.preset.id === "max" && !(preview && it.zoom > 1)) return { s: W / iw, cx: iw / 2, cy: ih / 2 };
  const base = S.preset.id === "max" ? W / iw : S.fit === "cover" ? Math.max(W / iw, H / ih) : Math.min(W / iw, H / ih);
  const s = base * it.zoom;
  const hw = W / s / 2, hh = H / s / 2;
  const cl = (c, half, len) => (half * 2 >= len ? len / 2 : Math.min(len - half, Math.max(half, c)));
  it.cx = cl(it.cx, hw, iw); it.cy = cl(it.cy, hh, ih);
  return { s, cx: it.cx, cy: it.cy };
}
function render(ctx, it, W, H, scale = 1, preview = false) {
  const L = layout(it, W, H, preview), fmt = S.fmt;
  const cut = S.cutout && it.mask && !S.peek;
  const transparent = $("#transparent").checked && (fmt === "image/png" || fmt === "image/webp" || fmt === "image/avif");
  ctx.clearRect(0, 0, W * scale, H * scale);
  if (!transparent && (S.fit === "contain" || fmt === "image/jpeg" || cut)) { ctx.fillStyle = S.fit === "contain" || cut ? $("#bg").value : "#ffffff"; ctx.fillRect(0, 0, W * scale, H * scale); }
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  const s = L.s * scale;
  ctx.drawImage(cut ? composite(it) : it.bmp, (W * scale) / 2 - L.cx * s, (H * scale) / 2 - L.cy * s, it.bmp.width * s, it.bmp.height * s);
  return L;
}

// ---------- náhled ----------
const view = $("#view"), vctx = view.getContext("2d");
function draw() {
  const it = S.items[S.cur]; if (!it) return;
  const [W, H] = outSize(it);
  const wrap = $("#frameWrap"), maxW = wrap.clientWidth - 36, maxH = Math.min(innerHeight * 0.62, 640);
  const k = Math.min(maxW / W, maxH / H, 1), dpr = Math.min(devicePixelRatio, 2);
  view.style.width = Math.round(W * k) + "px"; view.style.height = Math.round(H * k) + "px";
  view.width = Math.round(W * k * dpr); view.height = Math.round(H * k * dpr);
  const L = render(vctx, it, W, H, k * dpr, true);
  $("#dims").textContent = `${W} × ${H} px`;
  // upozornění, když se fotka musí zvětšovat
  const w = $("#warn");
  if (S.preset.id !== "max" && L.s > 1.02) { w.hidden = false; w.textContent = `Výřez z fotky je menší než výstup (zvětšení ${L.s.toFixed(1)}×), výsledek bude méně ostrý.`; } else w.hidden = true;
  view.style.cursor = brushOn() ? "none" : S.preset.id === "max" && it.zoom <= 1 ? "default" : "";
  updateTools();
}
addEventListener("resize", () => draw());

// tažení a přibližování
let drag = null;
view.addEventListener("pointerdown", (e) => {
  const it = S.items[S.cur]; if (!it) return;
  view.setPointerCapture(e.pointerId);
  if (brushOn()) { strokeStart(e); return; }
  if (S.preset.id === "max" && it.zoom <= 1) return;
  view.classList.add("drag");
  drag = { x: e.clientX, y: e.clientY, cx: it.cx, cy: it.cy };
});
view.addEventListener("pointermove", (e) => {
  moveRing(e);
  if (stroke) { strokeMove(e); return; }
  if (!drag) return;
  const it = S.items[S.cur], [W, H] = outSize(it), L = layout(it, W, H, true);
  const k = view.clientWidth / W;                          // obrazovkové px na výstupní px
  it.cx = drag.cx - (e.clientX - drag.x) / (L.s * k); it.cy = drag.cy - (e.clientY - drag.y) / (L.s * k);
  draw();
});
const endDrag = () => { if (stroke) strokeEnd(); if (drag) { drag = null; view.classList.remove("drag"); estimate(); } };
view.addEventListener("pointerup", endDrag); view.addEventListener("pointercancel", endDrag);
view.addEventListener("wheel", (e) => {
  const it = S.items[S.cur]; if (!it) return;
  e.preventDefault();
  it.zoom = Math.min(4, Math.max(1, it.zoom * Math.exp(-e.deltaY * 0.0015)));
  $("#zoom").value = it.zoom; draw(); moveRing(e); estimateSoon();
}, { passive: false });
view.addEventListener("dblclick", () => $("#reset").click());
$("#zoom").addEventListener("input", (e) => { const it = S.items[S.cur]; if (!it) return; it.zoom = +e.target.value; draw(); estimateSoon(); });
$("#reset").addEventListener("click", () => { const it = S.items[S.cur]; if (!it) return; it.zoom = 1; it.cx = it.bmp.width / 2; it.cy = it.bmp.height / 2; $("#zoom").value = 1; draw(); estimate(); });

// ---------- nastavení ----------
const pBox = $("#presets");
PRESETS.forEach((p) => {
  const b = document.createElement("button");
  b.type = "button"; b.className = "preset" + (p === S.preset ? " on" : "");
  b.innerHTML = `${p.name}<small>${p.w ? `${p.w} × ${p.h}` : p.id === "max" ? "celá fotka, jen zmenšit" : "šířka × výška"}</small>`;
  b.addEventListener("click", () => {
    S.preset = p; pBox.querySelectorAll(".preset").forEach((x) => x.classList.toggle("on", x === b));
    $("#custom").hidden = p.id !== "custom"; $("#maxBox").hidden = p.id !== "max"; $("#fitSeg").hidden = p.id === "max";
    updateBgRow(); draw(); estimate();
  });
  pBox.appendChild(b);
});
$("#custom").hidden = true; $("#maxBox").hidden = S.preset.id !== "max"; $("#fitSeg").hidden = S.preset.id === "max";
for (const id of ["#cw", "#ch", "#maxSide"]) $(id).addEventListener("input", () => { draw(); estimateSoon(); });
document.querySelectorAll("[data-fit]").forEach((b) => b.addEventListener("click", () => {
  S.fit = b.dataset.fit; document.querySelectorAll("[data-fit]").forEach((x) => x.classList.toggle("on", x === b)); updateBgRow(); draw(); estimate();
}));
function updateBgRow() {
  $("#bgRow").hidden = !(S.cutout || (S.fit === "contain" && S.preset.id !== "max"));
  $("#jpgNote").hidden = !(S.fmt === "image/jpeg" && !$("#bgRow").hidden);
}
for (const id of ["#bg", "#transparent"]) $(id).addEventListener("input", () => { draw(); estimateSoon(); });
document.querySelectorAll("[data-fmt]").forEach((b) => b.addEventListener("click", () => {
  if (b.disabled) return;
  S.fmt = b.dataset.fmt; document.querySelectorAll("[data-fmt]").forEach((x) => x.classList.toggle("on", x === b));
  $("#qRow").hidden = S.fmt === "image/png"; updateBgRow(); draw(); estimate();
}));
$("#quality").addEventListener("input", (e) => { S.quality = e.target.value / 100; $("#qOut").textContent = e.target.value; estimateSoon(); });

// umí prohlížeč uložit AVIF?
(() => {
  const c = document.createElement("canvas"); c.width = c.height = 2;
  c.toBlob((b) => {
    S.avif = !!b && b.type === "image/avif";
    if (!S.avif) $("#avifNote").hidden = false;
  }, "image/avif", 0.5);
})();

// Když canvas AVIF neumí (Chrome), kóduje ho WebAssembly (libaom přes jSquash), načte se až při prvním použití.
let avifWasm;
const avifEncoder = () => (avifWasm ??= import("https://esm.sh/@jsquash/avif@2.1.1/encode.js").then((m) => m.default));

// ---------- export ----------
async function encode(it) {
  if (S.cutout) await cutReady(it);
  const [W, H] = outSize(it);
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d", { willReadFrequently: S.fmt === "image/avif" && !S.avif });
  render(g, it, W, H, 1);
  if (S.fmt === "image/avif" && !S.avif) {
    const enc = await avifEncoder();
    const buf = await enc(g.getImageData(0, 0, W, H), { quality: Math.round(S.quality * 100), speed: 7 });
    return new Blob([buf], { type: "image/avif" });
  }
  return new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error("encode"))), S.fmt, S.fmt === "image/png" ? undefined : S.quality));
}
const fmtB = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + " MB" : Math.max(1, Math.round(n / 1e3)) + " kB");
let estT, estN = 0;
function estimateSoon() { clearTimeout(estT); estT = setTimeout(estimate, 250); }
async function estimate() {
  const it = S.items[S.cur]; if (!it) return;
  const n = ++estN;
  $("#sIn").textContent = fmtB(it.file.size); $("#sOut").textContent = "…";
  if (S.cutout && !it.mask) return; // odhad dopočítá, až bude pozadí pryč
  try {
    const b = await encode(it); if (n !== estN) return;
    $("#sOut").textContent = fmtB(b.size);
    const save = 1 - b.size / it.file.size;
    $("#sSave").textContent = save > 0 ? Math.round(save * 100) + " %" : "–";
  } catch { $("#sOut").textContent = "chyba"; }
}
function outName(it) {
  const [W, H] = outSize(it), base = it.file.name.replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N}_-]+/gu, "-").slice(0, 60) || "fotka";
  return `${base}${S.cutout ? "-bez-pozadi" : ""}-${W}x${H}.${EXT[S.fmt]}`;
}
function save(blob, name) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
$("#dl").addEventListener("click", async () => { const it = S.items[S.cur]; if (it) save(await encode(it), outName(it)); });
$("#dlAll").addEventListener("click", async () => {
  if (!S.items.length) return;
  const btn = $("#dlAll"); btn.disabled = true;
  const files = [], used = new Set();
  for (let i = 0; i < S.items.length; i++) {
    btn.textContent = `Ukládám ${i + 1}/${S.items.length}…`;
    let name = outName(S.items[i]);
    for (let k = 2; used.has(name); k++) name = name.replace(/(\.\w+)$/, `-${k}$1`);
    used.add(name);
    files.push({ name, data: new Uint8Array(await (await encode(S.items[i])).arrayBuffer()) });
  }
  save(zip(files), S.cutout ? "fotky-bez-pozadi.zip" : "orezane-fotky.zip");
  btn.disabled = false; renderThumbs();
  toast(`Hotovo: ${files.length} ${files.length === 1 ? "fotka" : files.length < 5 ? "fotky" : "fotek"} v ZIPu`);
});

// Jednoduchý ZIP bez komprese (obrázky už komprimované jsou)
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (d) => { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  const now = new Date(), time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true); h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true);
    h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(h, name, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true); c.setUint32(20, f.data.length, true); c.setUint32(24, f.data.length, true);
    c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    central.push(c, name);
    off += 30 + name.length + f.data.length;
  }
  const cSize = central.reduce((s, p) => s + p.byteLength, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cSize, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, e], { type: "application/zip" });
}

let tt;
function toast(msg, ms = 2200) { const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("on"), ms); }

// ---------- odstranění pozadí (pozadi.js ve Web Workeru) ----------
let worker = null, busy = null, modelReady = false, dl = null, cutStep = "";
const waiters = new Map();   // položka → funkce, které čekají na výsledek
function getWorker() {
  if (worker) return worker;
  worker = new Worker(`pozadi.js?v=14${IOS ? `&lvl=${iosLvl}` : ""}`, { type: "module" });
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === "progress") { dl = m; showCutStatus(); return; }
    if (m.type === "trying") { try { localStorage.setItem(KROK_LVL, m.lvl); } catch {} return; }
    if (m.type === "device") { modelReady = true; dl = null; showCutStatus(); return; }
    if (m.type === "working") { krok("odstraňování pozadí"); return; }
    if (m.type === "step") { cutStep = `${m.k} / ${m.n}`; showCutStatus(); return; }
    const it = busy; busy = null; cutStep = "";
    if (it && it.cutState !== "removed") {
      if (m.type === "done") { setCut(it, maskCanvas(m)); it.cutState = "done"; }
      else {
        // i když model selže, jde pozadí smazat ručně štětcem
        it.cutState = "error"; setCut(it, null); console.warn("pozadí", m.message);
        toast(`${it.file.name}: pozadí se nepodařilo odstranit automaticky, smažte ho štětcem.`);
      }
      (waiters.get(it) || []).forEach((f) => f()); waiters.delete(it);
      if (it === S.items[S.cur]) { draw(); estimate(); }
      renderThumbs();
    }
    krok(""); showCutStatus(); queueCuts();
  };
  worker.onerror = (e) => {
    console.warn(e); krok(""); toast("Odstranění pozadí se nepodařilo spustit.");
    if (busy) { busy.cutState = "error"; setCut(busy, null); (waiters.get(busy) || []).forEach((f) => f()); waiters.delete(busy); busy = null; }
    showCutStatus();
  };
  return worker;
}
// zpracuje další fotku: aktuální má přednost
async function queueCuts() {
  if (!S.cutout || busy) return;
  const cur = S.items[S.cur];
  const it = cur && cur.cutState === "none" ? cur : S.items.find((x) => x.cutState === "none");
  if (!it) return;
  if (iosLvl >= 3) {
    // na tomto zařízení automatika nejde: fotka zůstane celá, pozadí se maže štětcem
    for (const x of S.items) if (x.cutState === "none") { x.cutState = "error"; setCut(x, null); (waiters.get(x) || []).forEach((f) => f()); waiters.delete(x); }
    renderThumbs(); showCutStatus(); draw(); estimate(); return;
  }
  busy = it; it.cutState = "work"; showCutStatus();
  // model pracuje v 1024 × 1024, větší vstup by jen zabíral paměť (na iPhonu stránku shodí); maska se pak roztáhne na fotku
  // posílají se jen pixely (ImageData) – worker pak nepotřebuje OffscreenCanvas, který starší Safari nemá
  const k = Math.min(1, 1024 / Math.max(it.bmp.width, it.bmp.height)), c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(it.bmp.width * k)); c.height = Math.max(1, Math.round(it.bmp.height * k));
  const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(it.bmp, 0, 0, c.width, c.height);
  const px = g.getImageData(0, 0, c.width, c.height); c.width = c.height = 0;
  krok(modelReady ? "odstraňování pozadí" : "stažení a spuštění modelu");
  getWorker().postMessage({ id: 1, w: px.width, h: px.height, data: px.data.buffer }, [px.data.buffer]);
}
function cutReady(it) {
  if (it.mask || it.cutState === "error") return Promise.resolve();
  if (it.cutState === "none") queueCuts();
  return new Promise((r) => { const a = waiters.get(it) || []; a.push(r); waiters.set(it, a); });
}
function showCutStatus() {
  const it = S.items[S.cur], box = $("#cutStatus");
  $("#peek").hidden = !(S.cutout && it?.mask);
  showBatch();
  if (!S.cutout || !it || it.mask || it.cutState === "none") { box.hidden = true; return; }
  box.hidden = false;
  const bar = $("#cutBar"), barBox = $("#cutBarBox");
  if (!modelReady && dl) {
    const pct = dl.total ? Math.round((dl.loaded / dl.total) * 100) : 0;
    $("#cutText").textContent = dl.net
      ? `Stahuji model pro odstranění pozadí (jen poprvé) · ${pct} % z ${fmtB(dl.total)}`
      : `Načítám model z mezipaměti · ${pct} %`;
    barBox.classList.remove("indet"); bar.style.width = pct + "%";
  } else {
    $("#cutText").textContent = !modelReady ? "Připravuji odstranění pozadí…" : it === busy ? (cutStep ? `Odstraňuji pozadí, zpřesňuji (${cutStep})…` : "Odstraňuji pozadí…") : "Čeká ve frontě…";
    barBox.classList.add("indet"); bar.style.width = "";
  }
}
document.querySelectorAll("[data-cut]").forEach((b) => b.addEventListener("click", () => {
  S.cutout = b.dataset.cut === "1";
  document.querySelectorAll("[data-cut]").forEach((x) => x.classList.toggle("on", x === b));
  $("#cutNote").hidden = !S.cutout;
  updateBgRow(); renderThumbs(); showCutStatus(); queueCuts(); draw(); estimate();
}));
// porovnání s originálem: podržet tlačítko
const peek = $("#peek");
const peekOn = (v) => { S.peek = v; draw(); };
peek.addEventListener("pointerdown", () => peekOn(true));
for (const t of ["pointerup", "pointerleave", "pointercancel"]) peek.addEventListener(t, () => S.peek && peekOn(false));
peek.addEventListener("keydown", (e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); peekOn(true); } });
peek.addEventListener("keyup", () => peekOn(false));
updateBgRow();

// ---------- štětec: ruční domazání / vrácení pozadí, kroky zpět a znovu ----------
// Úpravy se ukládají jako tahy (režim, velikost, body), ne jako kopie obrázku: zpět = znovu přehrát tahy od výsledku modelu.
const T = { tool: "move", size: 40 };
let stroke = null;
// Výřez = originál + maska (alfa). Maska má nejvýš 2048 px, takže 20 fotek se vejde do paměti;
// složený obrázek v plném rozlišení se drží jen pro jednu fotku (C), tu právě zobrazenou nebo ukládanou.
const C = { it: null, ver: -1, c: null };
// maska z workeru (pixely RGBA, důležitá je alfa) → canvas
function maskCanvas(m) {
  const c = document.createElement("canvas"); c.width = m.w; c.height = m.h;
  c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(m.data), m.w, m.h), 0, 0);
  return c;
}
function setCut(it, bitmap) {
  const iw = it.bmp.width, ih = it.bmp.height, k = Math.min(1, 2048 / Math.max(iw, ih));
  it.maskBase = bitmap;
  it.mask = document.createElement("canvas");
  it.mask.width = bitmap?.width || Math.round(iw * k); it.mask.height = bitmap?.height || Math.round(ih * k);
  it.ms = it.mask.width / iw;
  it.strokes = []; it.redo = [];
  resetMask(it);
}
function resetMask(it) {
  const g = it.mask.getContext("2d");
  g.clearRect(0, 0, it.mask.width, it.mask.height);
  if (it.maskBase) g.drawImage(it.maskBase, 0, 0); else { g.fillStyle = "#fff"; g.fillRect(0, 0, it.mask.width, it.mask.height); }
  it.ver++;
}
function composite(it) {
  const iw = it.bmp.width, ih = it.bmp.height;
  if (C.it === it && C.ver === it.ver) return C.c;
  C.c ??= document.createElement("canvas");
  if (C.c.width !== iw || C.c.height !== ih) { C.c.width = iw; C.c.height = ih; }
  C.it = it; C.ver = it.ver;
  recompose(it, 0, 0, iw, ih);
  return C.c;
}
function recompose(it, x, y, w, h) {
  const g = C.c.getContext("2d");
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.clearRect(x, y, w, h);
  g.globalCompositeOperation = "source-over"; g.drawImage(it.bmp, 0, 0);
  g.globalCompositeOperation = "destination-in"; g.imageSmoothingQuality = "high";
  g.drawImage(it.mask, 0, 0, it.bmp.width, it.bmp.height);
  g.restore();
}
const brushOn = () => { const it = S.items[S.cur]; return T.tool !== "move" && S.cutout && !!it?.mask && !S.peek; };
function updateTools() {
  const it = S.items[S.cur], on = S.cutout && !!it?.mask;
  $("#tools").hidden = !on;
  if (!on) { $("#ring").hidden = true; return; }
  $("#undo").disabled = !it.strokes.length; $("#redo").disabled = !it.redo.length;
}
// obrazovka → pixely fotky
function toImg(e) {
  const it = S.items[S.cur], [W, H] = outSize(it), L = layout(it, W, H, true);
  const r = view.getBoundingClientRect(), k = r.width / W;
  const ox = (e.clientX - r.left) / k, oy = (e.clientY - r.top) / k;
  return { x: L.cx + (ox - W / 2) / L.s, y: L.cy + (oy - H / 2) / L.s, scale: L.s * k };
}
// tah do masky (souřadnice v px fotky); smazat = průhledné, vrátit = neprůhledné
function paint(it, mode, r, pts) {
  const g = it.mask.getContext("2d");
  g.save(); g.scale(it.ms, it.ms);
  g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
  if (pts.length === 1) g.lineTo(pts[0][0] + 0.01, pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.lineCap = g.lineJoin = "round"; g.lineWidth = r * 2; g.strokeStyle = "#fff";
  g.globalCompositeOperation = mode === "erase" ? "destination-out" : "source-over";
  g.stroke(); g.restore();
  it.ver++;
  // složený obrázek přepočítat jen v okolí tahu
  if (C.it === it && C.ver === it.ver - 1) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const pad = r + 2 / it.ms + 2;
    x0 = Math.max(0, Math.floor(x0 - pad)); y0 = Math.max(0, Math.floor(y0 - pad));
    x1 = Math.min(it.bmp.width, Math.ceil(x1 + pad)); y1 = Math.min(it.bmp.height, Math.ceil(y1 + pad));
    if (x1 > x0 && y1 > y0) recompose(it, x0, y0, x1 - x0, y1 - y0);
    C.ver = it.ver;
  }
}
function strokeStart(e) {
  const it = S.items[S.cur], p = toImg(e);
  composite(it);
  stroke = { it, mode: T.tool, r: T.size / 2 / p.scale, pts: [[p.x, p.y]] };
  paint(it, stroke.mode, stroke.r, stroke.pts); draw();
}
function strokeMove(e) {
  const p = toImg(e), last = stroke.pts[stroke.pts.length - 1];
  if (Math.hypot(p.x - last[0], p.y - last[1]) < stroke.r * 0.15) return;
  stroke.pts.push([p.x, p.y]);
  paint(stroke.it, stroke.mode, stroke.r, [last, [p.x, p.y]]); draw();
}
function strokeEnd() {
  const st = stroke; stroke = null;
  st.it.strokes.push({ mode: st.mode, r: st.r, pts: st.pts }); st.it.redo = [];
  updateTools(); estimateSoon();
}
function rebuild(it) {
  resetMask(it);
  for (const st of it.strokes) paint(it, st.mode, st.r, st.pts);
}
// průběh u víc fotek
function showBatch() {
  const box = $("#batch"), n = S.items.length;
  if (!S.cutout || n < 2) { box.hidden = true; return; }
  const done = S.items.filter((x) => x.mask).length;
  box.hidden = false;
  $("#batchText").textContent = done === n ? `Pozadí odstraněno u všech ${n} fotek` : `Odstraňuji pozadí: ${done} / ${n}`;
  $("#batchBar").style.width = (done / n) * 100 + "%";
}
function step(dir) {
  const it = S.items[S.cur]; if (!it?.mask || stroke) return;
  const [from, to] = dir < 0 ? [it.strokes, it.redo] : [it.redo, it.strokes];
  if (!from.length) return;
  to.push(from.pop()); rebuild(it); draw(); estimateSoon();
}
// kruh pod kurzorem ukazuje velikost štětce
const ring = $("#ring");
function moveRing(e) {
  if (!brushOn() || e.pointerType === "touch") { ring.hidden = true; return; }
  const wr = $("#frameWrap").getBoundingClientRect();
  ring.hidden = false;
  ring.style.width = ring.style.height = T.size + "px";
  ring.style.transform = `translate(${e.clientX - wr.left - T.size / 2}px, ${e.clientY - wr.top - T.size / 2}px)`;
  ring.classList.toggle("restore", T.tool === "restore");
}
view.addEventListener("pointerleave", () => (ring.hidden = true));
document.querySelectorAll("[data-tool]").forEach((b) => b.addEventListener("click", () => {
  T.tool = b.dataset.tool; document.querySelectorAll("[data-tool]").forEach((x) => x.classList.toggle("on", x === b)); draw();
}));
$("#brushSize").addEventListener("input", (e) => { T.size = +e.target.value; });
$("#undo").addEventListener("click", () => step(-1));
$("#redo").addEventListener("click", () => step(1));
document.addEventListener("keydown", (e) => {
  if (e.target.closest?.("input[type=number], input[type=text], textarea")) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); step(e.shiftKey ? 1 : -1); }
  else if ((e.ctrlKey || e.metaKey) && k === "y") { e.preventDefault(); step(1); }
  else if (!e.ctrlKey && !e.metaKey && !e.altKey && S.cutout && S.items[S.cur]?.mask) {
    const t = { e: "erase", r: "restore", v: "move" }[k];
    if (t) document.querySelector(`[data-tool="${t}"]`).click();
    if (k === "[" || k === "]") { T.size = Math.min(160, Math.max(6, T.size + (k === "]" ? 8 : -8))); $("#brushSize").value = T.size; }
  }
});
