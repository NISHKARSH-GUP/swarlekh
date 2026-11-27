# Decisions

Each entry: what was decided, and why. Newest at the bottom.

1. **JSON file store instead of SQLite.** The brief allows it. Native SQLite builds (better-sqlite3) add a compile step and architecture risk in Docker, and we only get one submission. Writes are atomic (temp file, then rename). Sessions are one file each. Audio is one WAV per piece under `data/audio/<session>/`.
2. **One package, three folders (`shared/`, `server/`, `web/`).** Vite builds the web app and esbuild bundles the server. Both read `shared/`, which holds the document model, cleanup, command matcher and types. This means the server and the tests run the exact code the browser runs.
3. **Sarvam parameters checked against docs.sarvam.ai on 27 Nov 2026.**
   - STT uses `POST /speech-to-text` with `model=saaras:v4`, `mode=transcribe` and `keyterms` as a JSON array (at most 50 items, at most 64 characters each).
   - TTS uses `POST /text-to-speech` with `bulbul:v3`, speaker `shubh` and mp3 at 22050 Hz. The TTS field is `language_code`, not `target_language_code`.
   - The docs list `verbatim` as the mode that keeps fillers, so `transcribe` is the standard mode.
4. **Dictation pieces are 16 kHz WAV from the VAD. Command clips are MediaRecorder webm/opus.** Commands are push-to-talk and must not depend on VAD timing. Sarvam accepts both formats.
5. **Undo stores whole-answer snapshots, capped at 100.** This is exact and simple. Exam answers are small. The brief asks for at least 50.
6. **A piece continues an unterminated sentence.** People pause mid-sentence, so the first fragment of a new piece joins the previous sentence when that sentence has no end mark. A new paragraph or new point forces a fresh sentence. Each sentence keeps per-piece parts, so "scratch that" removes exactly one piece's words, even when the piece was merged into a sentence.
7. **Captions are not an ARIA live region.** The tool already speaks every caption aloud. A live region would make a screen reader say the same thing again, on top of the tool. The state pill is `role=status` with polite updates. An opt-in "my screen reader speaks instead" mode is a later item.
8. **Destructive commands need higher match confidence (0.85 vs 0.75).** Sound-alikes such as "sentense" score 0.85, near spellings score 0.7, and number homophones such as "to" for 2 score 0.8 on the number slot only. Unclear input is reported back ("I heard …") and nothing changes.
9. **End-to-end tests use a local fake Sarvam server (`tests/e2e/fake-sarvam.mjs`) behind the real proxy, plus Chromium's fake microphone fed from a WAV file.** This exercises the real VAD → WAV → proxy → append → read-back path without spending credits. It is separate from the golden-set replay harness, which records real responses.
10. **Network failures never drop a piece.** Audio goes to IndexedDB before transcription. Transcription retries with backoff, without limit, for network errors. Pieces left untranscribed are retried on reload and when the browser comes back online.
11. **Commit messages carry no tool attribution.** On 27 Nov 2026, at the owner's request, the first four commit messages were rewritten to drop a co-author line, and main was force-pushed once. Code, dates and order are unchanged. This is the only history rewrite; the "never rewrite history" rule stands from here on.
