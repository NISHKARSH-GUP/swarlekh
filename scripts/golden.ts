// Golden audio set tooling.
//   npm run golden:record      → opens a browser recorder at http://localhost:3300 (any OS, any mic)
//   npm run golden:synth       → macOS only: makes stand-in clips with `say` so the harness runs before real recordings
//   npm run golden:transcribe  → sends every clip to real Sarvam ONCE, saves raw responses to fixtures/responses (needs key)
//   npm run golden:report      → computes the three numbers from saved responses (free, repeatable)
import { promises as fs, existsSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { sarvamStt } from '../server/src/sarvam';
import { COMMAND_KEYTERMS } from '../shared/commands';
import { questionKeyterms } from '../shared/keyterms';
import { SAMPLE_PAPER } from '../shared/sample-paper';
import { scoreGolden, type GoldenClip, type GoldenResponse } from '../shared/golden';

const ROOT = path.resolve('fixtures');
const AUDIO = path.join(ROOT, 'audio');
const RESP = path.join(ROOT, 'responses');
const manifest = async () => JSON.parse(await fs.readFile(path.join(ROOT, 'golden.json'), 'utf8')) as { clips: GoldenClip[] };

try {
  process.loadEnvFile?.('.env');
} catch {
  /* optional */
}

async function synth() {
  const { clips } = await manifest();
  await fs.mkdir(AUDIO, { recursive: true });
  const tmp = path.join(AUDIO, '.tmp.aiff');
  for (const c of clips) {
    const out = path.join(AUDIO, `${c.id}.wav`);
    if (existsSync(out) && !(await isSynthetic(c.id))) continue; // never overwrite a human recording
    const voice = c.lang === 'hi-IN' ? 'Lekha' : 'Rishi';
    const text = c.say.replace(/\[pause\]/g, '[[slnc 1500]]');
    execFileSync('say', ['-v', voice, '-o', tmp, text]);
    execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', tmp, out]);
    await fs.writeFile(path.join(AUDIO, `${c.id}.source`), 'synthetic\n');
    process.stdout.write('.');
  }
  await fs.rm(tmp, { force: true });
  console.log(`\n${clips.length} clips in ${AUDIO} (synthetic stand-ins; re-record with npm run golden:record)`);
}
const isSynthetic = async (id: string) =>
  (await fs.readFile(path.join(AUDIO, `${id}.source`), 'utf8').catch(() => 'human')).trim() === 'synthetic';

async function transcribe() {
  const { clips } = await manifest();
  await fs.mkdir(RESP, { recursive: true });
  const dictTerms = questionKeyterms(SAMPLE_PAPER.questions.map((q) => q.text).join(' '));
  const only = process.argv[3];
  let n = 0;
  for (const c of clips) {
    if (only && !c.id.startsWith(only)) continue;
    const file = path.join(AUDIO, `${c.id}.wav`);
    if (!existsSync(file)) {
      console.log(`skip ${c.id}: no audio`);
      continue;
    }
    const audio = await fs.readFile(file);
    const r = await sarvamStt(audio, 'audio/wav', {
      languageCode: c.kind === 'command' ? 'en-IN' : c.lang,
      keyterms: c.kind === 'command' ? COMMAND_KEYTERMS : dictTerms,
    });
    const out: GoldenResponse = {
      id: c.id,
      transcript: r.transcript,
      ms: r.ms,
      source: (await isSynthetic(c.id)) ? 'synthetic' : 'human',
      recordedAt: new Date().toISOString(),
      raw: r.raw,
    };
    await fs.writeFile(path.join(RESP, `${c.id}.json`), JSON.stringify(out, null, 1) + '\n');
    console.log(`${c.id.padEnd(26)} ${String(r.ms).padStart(5)} ms  ${r.transcript}`);
    n++;
  }
  console.log(`${n} responses saved to ${RESP}`);
}

async function loadResponses(): Promise<GoldenResponse[]> {
  if (!existsSync(RESP)) return [];
  const files = (await fs.readdir(RESP)).filter((f) => f.endsWith('.json'));
  return Promise.all(files.map(async (f) => JSON.parse(await fs.readFile(path.join(RESP, f), 'utf8'))));
}

async function report() {
  const { clips } = await manifest();
  const s = scoreGolden(clips, await loadResponses());
  const md = s.markdown;
  await fs.writeFile(path.resolve('docs/GOLDEN_REPORT.md'), md);
  console.log(md);
}

async function record() {
  const { clips } = await manifest();
  await fs.mkdir(AUDIO, { recursive: true });
  const page = RECORDER_HTML.replace('__CLIPS__', JSON.stringify(clips));
  http
    .createServer(async (req, res) => {
      if (req.method === 'GET' && req.url === '/') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page);
      if (req.method === 'GET' && req.url === '/status') {
        const done = clips.filter((c) => existsSync(path.join(AUDIO, `${c.id}.wav`)));
        const synth = await Promise.all(done.map((c) => isSynthetic(c.id)));
        return res.end(JSON.stringify(done.filter((_, i) => !synth[i]).map((c) => c.id)));
      }
      const m = req.url?.match(/^\/save\/([a-z0-9-]+)$/);
      if (req.method === 'POST' && m && clips.find((c) => c.id === m[1])) {
        const chunks: Buffer[] = [];
        for await (const ch of req) chunks.push(ch as Buffer);
        await fs.writeFile(path.join(AUDIO, `${m[1]}.wav`), Buffer.concat(chunks));
        await fs.writeFile(path.join(AUDIO, `${m[1]}.source`), 'human\n');
        return res.end('ok');
      }
      res.writeHead(404).end();
    })
    .listen(3300, () => console.log('Recorder: open http://localhost:3300 in Chrome. Ctrl+C when done.'));
}

const RECORDER_HTML = `<!doctype html><meta charset="utf-8"><title>Golden set recorder</title>
<style>body{font:20px/1.5 system-ui;max-width:760px;margin:48px auto;padding:0 24px;background:#F7F4EC;color:#1C1B19}
.say{font-size:32px;margin:24px 0;padding:24px;background:#fff;border-radius:10px}.meta{color:#55524B}
kbd{border:1px solid;border-radius:4px;padding:2px 6px;font-size:15px}.rec{color:#8E2A1E;font-weight:700}</style>
<p class="meta"><span id="pos"></span> · <span id="id"></span> · <span id="kind"></span></p>
<div class="say" id="say"></div><p id="notes" class="meta"></p>
<p id="state" role="status">Ready.</p>
<p class="meta"><kbd>Space</kbd> record / stop and save · <kbd>→</kbd> next · <kbd>←</kbd> back · <kbd>P</kbd> play back.
"[pause]" means pause about 1.5 seconds. Say it naturally; stumbles are part of the set.</p>
<script>
const clips=__CLIPS__;let i=0,done=new Set(),rec=null,buf=[],ctx,last;
const $=id=>document.getElementById(id);
function show(){const c=clips[i];$('pos').textContent=(i+1)+' of '+clips.length+' ('+done.size+' recorded)';$('id').textContent=c.id+(done.has(c.id)?' ✓ recorded':'');
$('kind').textContent=c.kind+' · '+c.lang;$('say').textContent=c.say;$('say').lang=c.lang.slice(0,2);$('notes').textContent=c.notes||'';}
function wav(s,r){const b=new ArrayBuffer(44+s.length*2),v=new DataView(b),w=(o,t)=>[...t].forEach((c,j)=>v.setUint8(o+j,c.charCodeAt(0)));
w(0,'RIFF');v.setUint32(4,36+s.length*2,true);w(8,'WAVE');w(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
v.setUint32(24,r,true);v.setUint32(28,r*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);w(36,'data');v.setUint32(40,s.length*2,true);
for(let k=0;k<s.length;k++){const x=Math.max(-1,Math.min(1,s[k]));v.setInt16(44+k*2,x<0?x*32768:x*32767,true)}return new Blob([b],{type:'audio/wav'})}
async function start(){ctx=new AudioContext({sampleRate:16000});const st=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true}});
const src=ctx.createMediaStreamSource(st),p=ctx.createScriptProcessor(4096,1,1);buf=[];p.onaudioprocess=e=>buf.push(new Float32Array(e.inputBuffer.getChannelData(0)));
src.connect(p);p.connect(ctx.destination);rec={st,p,src};$('state').innerHTML='<span class="rec">● Recording</span> — Space to stop';}
async function stop(){rec.p.disconnect();rec.src.disconnect();rec.st.getTracks().forEach(t=>t.stop());await ctx.close();
const n=buf.reduce((a,b)=>a+b.length,0),s=new Float32Array(n);let o=0;for(const b of buf){s.set(b,o);o+=b.length}rec=null;last=wav(s,16000);
await fetch('/save/'+clips[i].id,{method:'POST',body:last});done.add(clips[i].id);$('state').textContent='Saved '+(n/16000).toFixed(1)+' s. → for next.';show();}
addEventListener('keydown',e=>{if(e.code==='Space'){e.preventDefault();if(e.repeat)return;rec?stop():start()}
if(e.code==='ArrowRight'&&!rec){i=Math.min(clips.length-1,i+1);show();$('state').textContent='Ready.'}
if(e.code==='ArrowLeft'&&!rec){i=Math.max(0,i-1);show()}if(e.code==='KeyP'&&last)new Audio(URL.createObjectURL(last)).play()});
fetch('/status').then(r=>r.json()).then(ids=>{ids.forEach(x=>done.add(x));i=Math.max(0,clips.findIndex(c=>!done.has(c.id)));show()});
</script>`;

const cmd = process.argv[2];
const run = { synth, record, transcribe, report }[cmd as 'synth'];
if (!run) {
  console.log('usage: tsx scripts/golden.ts synth|record|transcribe|report');
  process.exit(1);
}
await run();
