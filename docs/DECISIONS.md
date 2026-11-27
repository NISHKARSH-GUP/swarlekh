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
11. **Commit messages carry no tool attribution.** On 27 Nov 2026, at the owner's request, the first four commit messages were rewritten to drop a co-author line, and main was force-pushed once. Code, dates and order are unchanged. The "never rewrite history" rule stands from here on, with one later exception (#18).
12. **What counts as a "wrong destructive action" in the golden set.** It counts an edit that changes the wrong thing: the wrong command, the wrong sentence, or the wrong word removed. A "replace X with Y" that finds the right X but mishears Y is reported in its own row, "replace text misheard". It is the same recognition risk as any dictated word. The tool reads the changed sentence back right away, so the student hears the result and can undo it. The first synthetic run had one such case ("leaf" heard as "leap"). The target (zero wrong destructive actions) is unchanged.
13. **"Replace X with X" does nothing.** When both words come back the same, the recogniser has normalised a spelling. The tool reports what it heard, changes nothing, and suggests "spell".
14. **First human golden-set run (27 Nov 2026, one speaker, 78 clips).** "Redo" was heard as "Undo" both times it was recorded, by the synthetic voice and by the human voice. "Put it back" now also means redo, and the help text offers it. The miss is kept in the report.
15. **Golden-set scoring normalisation.** Before comparing words, scoring joins hyphenated words ("by-product" = "byproduct") and treats British and American spellings as the same ("kilometres" = "kilometers"). The expected text for dict-en-11 is written with digits ("300000"), because Sarvam's standard mode writes numbers as digits. Neither change hides a recognition error. Both remove differences in formatting.
16. **Standalone hesitation sounds (um, uh, erm, hmm) are removed in cleanup.** Sarvam's standard mode still returned "um" once. Removing only these exact standalone tokens is deterministic and never changes a real word. The test checks that "umbrella" and "human" are left alone.
17. **Golden-set audio is not committed by default.** The WAVs are a real person's voice, so `fixtures/audio/*.wav` is gitignored until the owner agrees to publish them. The saved provider responses, which are text only, are committed. They are what the tests replay.
18. **Second history rewrite (27 Nov 2026, at the owner's request).** The golden-set voice recordings were pushed by mistake, because the earlier synthetic WAVs were already tracked and `.gitignore` did not apply to them. `fixtures/audio` was removed from the last three commits and main was force-pushed. Code and saved responses are unchanged. Recordings are now gitignored.
19. **Fonts.** Display: Source Serif 4. Body: Atkinson Hyperlegible Next. Indian scripts: Noto Sans Devanagari, Bengali, Gujarati, Kannada, Malayalam, Oriya, Gurmukhi, Tamil and Telugu. All are SIL OFL 1.1, installed from Fontsource and bundled by Vite, so nothing loads from a CDN. The Fontshare faces in the first DESIGN.md draft are under the ITF Free Font License. Its terms for redistributing fonts inside a self-hostable app were not clear enough, so those faces were dropped. Atkinson Hyperlegible was designed for low-vision readers, which suits the sighted-but-low-vision users of the live view.
20. **Order in which a piece is saved (from the independent review).** Transcription now starts only after the piece's audio is in the browser (IndexedDB) and one upload to the server has finished or failed (at most 2 s). Before this change all three ran at once, so "saved before it is transcribed" was not literally true. Hold-C command clips are not stored, because they are not part of the answer. The README says so.
21. **CI runs without retries.** A retry can hide a flaky test. The shared fake recogniser is now reset before each test, and tests run one at a time, so a retry is no longer needed.
22. **What "time to feedback" means, and the fixes for Sarvam's slow tail.** For a command, feedback starts when C is released and ends when the spoken reply starts playing. For dictation, it ends with the capture tick: the tool stays silent while the student dictates, and the tick is the feedback. When the text arrives is reported separately. The first live run missed the 3 s target. The 95th percentile was 6.5 s for dictation text and 5.9 s for commands. Sarvam caused it: recognition's 95th percentile was 3.3 s, and the voice had a 2.7 s median for phrases not pre-recorded. Two fixes followed:
    - The server hedges slow Sarvam calls. After 1.5 s it sends a second identical request and uses whichever answers first.
    - A reply that waits more than 2.5 s for Sarvam's voice uses the browser voice instead.

    After the fixes, the command 95th percentile was 2.7 s. The target is unchanged. Text arrival is still reported, including its worst case, in docs/LATENCY_REPORT.md.
23. **Each person brings their own key, pasted in the app.** People who clone the repository have no key, and the owner's key is never shared. The Speech key page (`/settings`) sends a pasted key once to the Swarlekh server on the visitor's own computer. The server checks the key with one short Sarvam request, keeps it in its data volume with file mode 600, and uses it for that visitor's requests only. The key is never returned to the browser; the page shows only the last four characters. Setting or removing the key is limited to requests addressed to localhost from a localhost origin, so another site or a remote visitor cannot set or remove it. A key pasted in the app is used in preference to a `.env` key, because it is the person's latest choice. It applies at once, with no restart, and removing it falls back to `.env`. Without any key, the app runs on typed input and the browser voice, and the demo needs no key.
24. **The voice (27 Nov 2026, after the owner said it sounded robotic).** Sarvam took 5.7 to 6.6 s to voice the long welcome and question. That missed the 2.5 s deadline in #22, so the robotic browser voice was what played. The fixes:
    - Speech is split into sentences. All of them are requested from Sarvam at once, and the first plays as soon as it arrives.
    - The welcome and every question are fetched when the page loads.
    - The model moved from `bulbul:v3` ("shubh") to `bulbul:v4-flash`, which the Sarvam docs recommend, with the "Simran" narration voice in English and Hindi and a native narrator for other languages.
    - Each sentence uses its own language's voice.
    - Prompts are worded as speech ("It carries 5 marks, and you should write about 120 words") instead of a comma list.

    Checked in a browser: the 25 s welcome played entirely in Sarvam's voice from prefetched audio, with the browser voice used 0 times. The fixed phrases were regenerated in the new voice.
25. **Light theme only (owner's decision, 28 Nov 2026).** The brief asked for light and dark themes. The owner chose a single light theme because the app is used in examinations, where answer sheets are dark ink on light paper. Supervisors and examiners expect a sheet that looks like the printed one. The dark palette and the `prefers-color-scheme` switch were removed, and the page declares `color-scheme: light`. Contrast is unchanged (body text 16:1). Students who rely on dark mode for low vision can still use the operating system's invert or high-contrast settings, and the student never needs the screen.
26. **Page transitions use the browser's cross-document View Transitions (owner's request, 28 Nov 2026).** The pages are separate documents, so the transition is a few lines of CSS (`@view-transition`), not a client-side router rewrite:
    - The old page fades out in 140 ms, the new page rises in over 220 ms, and the Swarlekh name stays fixed.
    - It works in Chrome, Edge and Safari 18.2 or later. Other browsers switch instantly.
    - It is off under `prefers-reduced-motion`, as the brief requires.
    - Keyboard input is not delayed.
    - The app's script is render-blocking and its first render is synchronous, so the new page is revealed already drawn.
    - The nav is not morphed between pages, because pages with different links left a stretched ghost.

    Checked on every nav hop in Chromium.
27. **Hero illustration (owner's request, 28 Nov 2026: the landing page looked bland).** The hero illustration explains how the app works, not decoration and not a photo:
    - It shows speech cut into pieces at pauses, the numbered sentences they became, and a misheard word ("son") corrected to "sun" by a held-C spoken command.
    - It is drawn in HTML, CSS and SVG with real text in the site fonts, so it stays sharp at any size and loads nothing from outside.
    - Screen readers get one text description (`role="img"` with an `aria-label`).
    - Its short entrance animation is off under reduced motion.
    - A stock photo was ruled out: licensing is unclear, it would break the no-CDN rule, and a photo would not explain the product.
28. **The demo's voice is pre-recorded (owner's idea, 28 Nov 2026).** Without a key, the demo used to speak in the browser's robotic voice. Now:
    - The demo runs with a fixed clock, so it always says the same sentences. "Time left" is always "35 minutes 30 seconds left."
    - `npm run audio:demo` runs the demo offline, collects every line Swarlekh speaks, and records each sentence once in the Sarvam voice. That came to 18 clips, 943 characters and 1 MB, committed in `web/public/audio/demo/`. The recording script turns off request hedging, so no clip is paid for twice.
    - The player stitches replies together from the recorded sentences.
    - A unit test fails if the demo's wording changes without the clips being re-recorded.

    Checked on a server with no key: the full demo played 19 recorded clips, made 0 live Sarvam calls, and used the browser voice 0 times.
