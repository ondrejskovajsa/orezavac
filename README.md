# Ořezávač

Odstraní pozadí z fotky a zmenší a ořízne ji na přesné rozměry pro web a sociální sítě (Instagram, story, náhled odkazu, YouTube, LinkedIn…) a uloží je jako **WebP, AVIF, JPEG nebo PNG**.

Běží na **https://orezavac.ondrejskovajsa.cz**. Vše se děje v prohlížeči. Fotky nikam neodcházejí a výsledek neobsahuje GPS ani jiná metadata.

- až 20 fotek najednou (pozadí se odstraňuje postupně, vše se stáhne v ZIPu), každá s vlastním výřezem (tažení, kolečko myši / posuvník)
- režimy „Oříznout“, „Vejít celé“ (s okraji nebo průhledně) a „Jen zmenšit“
- odhad velikosti výsledku a stažení všeho v ZIPu
- **odstranění pozadí** umělou inteligencí přímo v prohlížeči (WebGPU, jinak WebAssembly), výsledek průhledně nebo s barvou
- **štětec** na ruční domazání nebo vrácení pozadí (E / R, velikost [ a ]), kroky **zpět / znovu** (Ctrl+Z / Ctrl+Y), přiblížení náhledu kolečkem
- bez sestavování: `index.html`, `style.css`, `app.js`, `pozadi.js` (Web Worker)

Odstranění pozadí: model [ORMBG](https://huggingface.co/onnx-community/ormbg-ONNX) (Apache 2.0) přes [Transformers.js](https://github.com/huggingface/transformers.js) (Apache 2.0). Model se stáhne při prvním použití (asi 45–90 MB) a pak zůstane v mezipaměti prohlížeče.

**iPhone / iPad:** Safari dává stránce málo paměti a plný model (vstup 1024 × 1024, ve WebAssembly ~600–700 MB) stránku shodí. Proto `models/ormbg-dyn/` obsahuje **upravenou kopii ORMBG** (Apache 2.0, upraveno: pevné cílové velikosti v uzlech `Resize` nahrazené poměrem 2×, vstup s proměnnou výškou a šířkou). Při vstupu 1024 × 1024 dává stejný výsledek jako originál. Na iPhonu se spouští se zmenšeným vstupem (~120 tisíc pixelů, zachovaný poměr stran; iPhone 12/13 při ~200 tisících spadl) a u menších objektů ještě jednou na výřezu kolem objektu. Když stránka přesto spadne, příště se použije ~80 tisíc pixelů a pak už jen ruční štětec.
