# ormbg-dyn

Upravená kopie modelu [ORMBG](https://huggingface.co/onnx-community/ormbg-ONNX) (soubor `onnx/model_uint8.onnx`), licence Apache 2.0.

Změna: 34 uzlů `Resize` mělo pevnou cílovou velikost (pro vstup 1024 × 1024); nahradil jsem ji poměrem 2× (`scales`) a vstup `pixel_values` i výstup `alphas` mají proměnnou výšku a šířku. Výška a šířka vstupu musí být násobky 64. Při 1024 × 1024 je výsledek totožný s originálem.
