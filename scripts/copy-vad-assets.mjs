// Copy the voice-activity model, worklet and onnxruntime wasm into web/public/vad so nothing loads from a CDN.
import { cpSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
const out = path.resolve('web/public/vad');
mkdirSync(out, { recursive: true });
const vad = path.resolve('node_modules/@ricky0123/vad-web/dist');
for (const f of ['vad.worklet.bundle.min.js', 'silero_vad_v5.onnx', 'silero_vad_legacy.onnx']) cpSync(path.join(vad, f), path.join(out, f));
const ort = path.resolve('node_modules/onnxruntime-web/dist');
for (const f of readdirSync(ort)) if (/^ort-wasm-simd-threaded.*\.(wasm|mjs)$/.test(f)) cpSync(path.join(ort, f), path.join(out, f));
console.log('VAD assets copied to', out);
