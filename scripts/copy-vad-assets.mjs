// Copy the voice-activity model, worklet and onnxruntime wasm into web/public/vad so nothing loads from a CDN.
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
const out = path.resolve('web/public/vad');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const vad = path.resolve('node_modules/@ricky0123/vad-web/dist');
for (const f of ['vad.worklet.bundle.min.js', 'silero_vad_v5.onnx']) cpSync(path.join(vad, f), path.join(out, f));
const ort = path.resolve('node_modules/onnxruntime-web/dist');
// onnxruntime-web/wasm (used by vad-web) loads only the plain SIMD-threaded build; the WebGPU/JSPI/asyncify
// variants are 75 MB we do not need.
for (const f of ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs']) cpSync(path.join(ort, f), path.join(out, f));
console.log('VAD assets copied to', out);
