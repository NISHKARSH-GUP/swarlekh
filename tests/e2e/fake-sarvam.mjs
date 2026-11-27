// Stand-in for api.sarvam.ai in end-to-end tests. Returns scripted transcripts in order; TTS returns short silence.
import http from 'node:http';
// Scripted transcripts. Dictation (WAV from the VAD) and commands (webm from push-to-talk) have separate lists.
const dictation = JSON.parse(process.env.FAKE_STT || '[]');
const commands = JSON.parse(process.env.FAKE_STT_COMMANDS || '[]');
let d = 0, c = 0;
const silence = (() => {
  const n = 1600, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40); return b.toString('base64');
})();
http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    if (req.url === '/__reset') { d = 0; c = 0; return res.end('ok'); }
    const VALID = ['test-key', 'sk_fake_valid_key_0001'];
    if (!VALID.includes(req.headers['api-subscription-key'])) { res.writeHead(403); return res.end('{"error":{"message":"invalid key"}}'); }
    res.setHeader('content-type', 'application/json');
    if (req.url === '/speech-to-text') {
      const body = Buffer.concat(chunks).toString('latin1');
      const isCommand = body.includes('clip.webm') || body.includes('scratch that');
      const t = isCommand ? (commands.length ? commands[c++ % commands.length] : 'Help.') : dictation.length ? dictation[d++ % dictation.length] : 'Hello.';
      console.log('[fake-sarvam] stt', body.includes('saaras:v4') ? 'model ok' : 'MODEL MISSING', '->', t);
      return res.end(JSON.stringify({ request_id: `r${d}-${c}`, transcript: t, language_code: 'en-IN' }));
    }
    if (req.url === '/text-to-speech') return res.end(JSON.stringify({ request_id: 't', audios: [silence] }));
    res.writeHead(404); res.end('{}');
  });
}).listen(Number(process.env.FAKE_PORT || 3999));
