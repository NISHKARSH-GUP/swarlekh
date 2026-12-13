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
10. **Network failures never drop a piece.** Audio goes to IndexedDB before transcription. Transcription retries with backoff, without limit, for network errors. Pieces left untranscribed are retried on reload and when the browser comes back online. (Since #48: a clip Sarvam itself refuses is given up after one retry and kept for the supervisor, and commands no longer wait forever behind a piece that has not landed.)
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
23. **Each person brings their own key, pasted in the app.** People who clone the repository have no key, and the owner's key is never shared. The Speech key page (`/settings`) sends a pasted key once to the Swarlekh server on the visitor's own computer. The server checks the key with one short Sarvam request, keeps it in its data volume with file mode 600, and uses it for that visitor's requests only. The key is never returned to the browser; the page shows only the last four characters. Setting or removing the key is limited to requests addressed to localhost from a localhost origin that also arrive from this computer (a loopback connection; in Docker the port is published on 127.0.0.1 only), so another site or a remote visitor cannot set or remove it (#48). A key pasted in the app is used in preference to a `.env` key, because it is the person's latest choice. It applies at once, with no restart, and removing it falls back to `.env`. Without any key, the app runs on typed input and the browser voice, and the demo needs no key.
24. **The voice (27 Nov 2026, after the owner said it sounded robotic).** Sarvam took 5.7 to 6.6 s to voice the long welcome and question. That missed the 2.5 s deadline in #22, so the robotic browser voice was what played. The fixes:
    - Speech is split into sentences. All of them are requested from Sarvam at once, and the first plays as soon as it arrives.
    - The welcome and every question are fetched when the page loads.
    - The model moved from `bulbul:v3` ("shubh") to `bulbul:v4-flash`, which the Sarvam docs recommend, with the "Simran" narration voice in English and Hindi and a native narrator for other languages, at 24 kHz. Malayalam and Odia have no Bulbul v4 Flash narrator yet, so the English narration voice reads them.
    - Each sentence uses its own language's voice.
    - Prompts are worded as speech ("It carries 5 marks, and you should write about 120 words") instead of a comma list.

    Checked in a browser: the 25 s welcome played entirely in Sarvam's voice from prefetched audio, with the browser voice used 0 times. The fixed phrases were regenerated in the new voice.
25. **Light theme only (owner's decision, 28 Nov 2026).** The brief asked for light and dark themes. The owner chose a single light theme because the app is used in examinations, where answer sheets are dark ink on light paper. Supervisors and examiners expect a sheet that looks like the printed one. The dark palette and the `prefers-color-scheme` switch were removed, and the page declares `color-scheme: light`. Contrast is unchanged (body text over 15:1). Students who rely on dark mode for low vision can still use the operating system's invert or high-contrast settings, and the student never needs the screen.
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
29. **The student speaks too, in a second recorded voice.** The demo's student lines, both dictation and held-C commands, are recorded in a male conversational Sarvam voice (`dev_en_conversational`), so judges can tell student and tool apart. That is 11 lines, 251 characters, in `web/public/audio/demo-student/`, recorded by `npm run audio:demo`. In the script the student says "sun", and the scripted recognition returns "son". That makes the demo's error-and-fix visible as well as audible. The drift test covers these lines too.
30. **A visitor's own key, kept in their browser tab (owner's request, 28 Nov 2026).** On a hosted copy, visitors need their own key, and nobody else's key may be used for their speech. The key is kept in `sessionStorage`, which the browser deletes when the tab or browser closes. It is never put in a cookie or saved on the server. Each speech request sends it in an `x-sarvam-key` header, and the server uses it for that request only and keeps nothing; error logs contain only the message. Before the browser keeps a key, `/api/settings/check-key` checks it with one 3-character Sarvam request, limited to 10 checks a minute per address. If a visitor's key is rejected, they are told to check it on the Speech key page.

    The brief's rule that "the key never reaches the browser" protects the server owner's key, and that rule still holds. This key belongs to the visitor and starts in their own browser.

    When more than one key is set, the order is: the visitor's tab key, then a key saved on the server, then `.env`. Saving a key on the server stays limited to localhost, because on a shared server a saved key would pay for every visitor.
31. **On the hosted demo, the creator's key is the default (owner's request, 28 Nov 2026).**
    - **The key is a secret on the host.** It is set as an environment variable there, never committed. A key in the public repository or Docker image could be copied out and used by anyone, and the brief forbids committing keys. A downloaded copy therefore has no key. Its demo still speaks (pre-recorded), and visitors can paste their own key.
    - **Labelling.** With `SARVAM_KEY_IS_SHARED=1`, pages say speech uses "the creator's key", and the key's last four characters are not shown.
    - **Estimated credits.** Sarvam has no balance API; its docs point to the dashboard, and an empty account answers 402. So the server counts what it sends with its own key, at Sarvam's published pay-as-you-go prices checked on 28 Nov 2026: speech-to-text ₹0.49 a minute, billed per second, and Bulbul v4 Flash ₹2 per 1,000 characters. Every request actually sent is counted, including a hedged second request. Visitors' own keys are never counted. The estimate is shown on `/settings` as "about X of Y left (estimated)". A real 402 marks the key used up.
    - **No spending limits (owner's decision).** There is no per-visitor or daily cap. The key is used until Sarvam reports an empty balance with a 402. From then on, students are told in plain words to add their own key or type. A floor can optionally be set with `SARVAM_CREDITS_FLOOR`, and has no default.
    - **No pre-fetching on the shared key.** Pre-fetching would cost credits on every page view, so the shared key fetches speech only when it is spoken. The sample paper's welcome and questions are pre-recorded, so they cost nothing.
    - **The estimate can reset.** On hosts with a temporary disk, it resets when the server restarts. The dashboard remains the true balance.
32. **"Redo" fixed at the source (28 Nov 2026).** The owner's clear "Redo." kept coming back as "Undo." Tests on that recording showed the cause was our own key terms. With "undo" listed before "redo", Sarvam returned "Undo."; with "redo" first, or a shorter list, it returned "Redo."; with no key terms, "Rido." The fix: "redo" now comes first in the key terms, and "rido" is a recognised sound-alike. Re-running all 53 recorded command clips gave 53 of 53, with 0 wrong destructive actions. Before the fix it was 52 of 53.
33. **Undo stores only the answer that changed.** Each step used to store a copy of every answer. On a 10-question paper with about 400-word answers and 120 edits, measured history was 6.3 MB with the old design, above the browser's roughly 5 MB local storage, and 574 KB with the new one. Undo and redo also say which question they changed when it is not the one open ("Undid dictation in question 10."). Older saved histories in the old format are dropped; answers are never touched.
34. **Half a second of pre-roll on command clips.** Recording starts a moment after C goes down, so a word spoken at once could be clipped. After Begin, if the microphone is already allowed, or from the first listen, a tap keeps the last 0.5 s of microphone audio in memory. It is never stored or sent unless C is held, and is put in front of the command. The pre-roll covers only the quiet time since Swarlekh last spoke, so its own voice is never sent. Command clips are now 16 kHz WAV, like dictation. If a browser cannot run the tap, the app falls back to the old recorder without pre-roll. The slice test confirms a 1.2 s hold sends at least 1.6 s of audio.
35. **Tested in three browsers (28 Nov 2026).** Playwright projects run the screens, demo, keyboard, supervisor, key page and a speech-capabilities check in Chromium, Firefox and WebKit, both locally and in CI. What came out of it:
    - **Firefox:** the whole speech path works with its fake microphone: the voice-activity model loads, 16 kHz command clips with pre-roll are produced, and mp3 plays.
    - **WebKit:** Playwright's build has no fake microphone, so the microphone path is a manual check in real Safari (ACCESSIBILITY.md row 13). Everything else passes.
    - **Keyboard:** Safari moves through links and buttons with Option+Tab unless "Press Tab to highlight each item" is on, so the keyboard test uses Option+Tab in WebKit. This is the platform's default, not a page bug.
    - **Firefox and axe:** Playwright's Firefox segfaults (signal 11 in the content process) while axe scans the finished demo and the answer sheet. The same scans pass in Chromium and WebKit, and in Firefox outside the test runner. Those two scans are skipped in Firefox only; every other Firefox test, including axe on the other pages, runs.
    - **No app behaviour changed.** Test browsers are muted, because headless Firefox and WebKit play audio aloud.
36. **Commands never hang if the pre-roll tap cannot start.** On CI's Linux runner, which has no sound system, Firefox's pre-roll tap never received audio, and holding C waited forever. That could happen on a real machine with broken audio too. Now:
    - The tap is trusted only while audio frames are arriving.
    - Resuming the audio context waits at most 300 ms.
    - If the tap is not working, the command uses the plain recorder without pre-roll.
37. **Muting test browsers must not reroute Web Audio in Chromium or Firefox.** The first muting wrapper patched `AudioNode.connect` in every test browser. In Chromium that stopped the voice-activity detector from producing pieces from the fake microphone, so the walking-slice test failed while the app itself worked. Real-key checks through the running app confirmed the app was fine. That was found by rebuilding an earlier passing commit (it failed the same way) and then running the test with and without the wrapper. Now Chromium is muted with `--mute-audio`, Firefox with `media.volume_scale`, and only WebKit, which has no microphone in tests, uses the in-page wrapper.
38. **A used-up key does not block a new one.** When the owner's first key ran out, Sarvam answered 402 and the server saved "exhausted". That flag outlived the switch to a new key, and speech stayed off. The usage count now records a short SHA-256 fingerprint of the key it belongs to, never the key itself, and starts fresh when the key changes. A count saved before fingerprints existed is not carried over.
39. **Hindi commands (11 Dec 2026).** In a session whose answer language is Hindi, command clips are sent to Sarvam as `hi-IN` with Hindi key terms, and the matcher accepts Hindi commands as well as English ones. How it was built and checked:
    - **What Saaras returns.** Before writing any pattern, 40 Hindi commands were spoken by Sarvam's Hindi voice and transcribed. Saaras writes numbers as digits ("वाक्य 2 पढ़ो"), ends with "।", sometimes spells आखिरी as "आखरी", and writes English commands in Devanagari ("नेक्स्ट क्वेश्चन"). Auto-detecting the language once returned Gurmukhi for "रद्द करो", so the language is set explicitly.
    - **Matching.** Devanagari vowel signs are combining marks, and the old cleanup removed them; it now keeps them. Nukta and chandrabindu spellings are folded to one form. Polite verb forms (पढ़िए, हटाइए) map to the familiar form. English words written in Devanagari map back to English, so "डिलीट सेंटेंस 2" works. Hindi ordinals (दूसरा वाक्य) are numbers. The same confidence rules apply, including the stricter one for destructive commands.
    - **Replace in Hindi.** "X की जगह Y लिखो" and "X को Y से बदलो". Word boundaries now count vowel signs as part of a word, so "पौध" never matches inside "पौधा".
    - **Result through the running app.** 20 commands (16 Hindi, 4 English), each spoken by two Sarvam voices and sent through `/api/stt` as command clips: 39 of 40 matched the intended command. The miss was the English word "undo" in the male voice, transcribed as "5"; it matched nothing, so nothing changed. The Hindi "वापस करो" worked in both voices.
    - **Limits.** These are synthetic voices, not students. Replies other than help stay in English. Other languages use the English commands.

40. **A tamper-evident answer record, not a tamper-proof one.** Exam boards need to know that nobody but the student changed an answer. Each session now keeps a hash chain (`shared/audit.ts`):
    - **What is recorded.** Whenever an answer changes, one entry is added for that question: its order, time, cause (the latest log event, such as `piece` or `edit`), the question and a SHA-256 digest of the answer's sentence texts with their paragraph and point marks. Each entry's hash covers the hash of the entry before it. Confirming submit adds a `submit` entry over every answer's digest. SHA-256 is written in plain TypeScript, so the browser, the server and the tests compute the same hashes; it is checked against the standard test vectors and Node's own SHA-256.
    - **What the sheet checks.** The answer sheet re-checks every link and hash, and compares each answer with its last recorded version. It prints "Record intact", the number of changes and a 12-character verification code taken from the last hash, or each problem in plain words: a broken link, an edited entry, an answer that does not match its record, a submitted session with no submit entry. The result is also in the JSON export.
    - **What the server adds.** On every save, if the server already holds a record and the incoming one does not start with exactly the same entries, it still saves the student's answers (they are never lost) and notes a break with the time and both lengths. Those notes are kept by the server only; whatever a browser sends in their place is ignored, and the review form keeps them. The sheet lists every break.
    - **The limits.** This makes changes evident, not impossible. Anyone holding both the session file and this code can rebuild a chain that checks out on its own. Two things make such a later edit visible: the server's check above, which catches a rewritten record sent through the app, and the verification code on an answer sheet printed (or the code written down) when the student submits, which a rebuilt chain with different answers cannot reproduce. Someone who edits the session file on the server disk directly is caught only by that code, so the supervisor should print the sheet or note the code at submission and keep it away from the server. The app does not yet speak the code to the student. Two tabs writing the same session also show up as a break, which is honest: there were two writers. Sessions saved before this change have no record and are reported as such; if one is reopened, its record starts from that moment. Undo is recorded as a new change, not a removal.
41. **A live exam-room view, polled, with one quiet live region.** An invigilator watching several blind candidates needs to see who is writing, who has stopped and whose time is up, without opening each sheet.
    - **A small summary, not whole sessions.** `GET /api/room` returns one summary per session (`shared/room.ts`): question, answered, words, time left (extra time included), time since the candidate last did something, the last event in plain words ("Command: read sentence", "Moved to question 3") and commands not understood. It carries no answer text and no log. The supervisor's page polls it every 3 s and the open answer sheet refreshes every 5 s until the session is submitted. Both pause while the tab is hidden and fetch at once when it is shown again.
    - **Polling, not a push channel.** A few candidates per room and a 3 s refresh need nothing more. It adds no server state, and works through any proxy.
    - **Idle means more than 2 minutes without candidate activity.** Swarlekh's own speech (for example timer announcements) does not count as activity, so it cannot make a stopped candidate look busy. Time up means the paper's time plus its extra time has run out. Submitted wins over both.
    - **Rows keep their place.** Sessions are ordered newest first by when they were created, not by last change, so rows do not jump about while candidates write.
    - **Only the count line is a live region** ("3 writing · 1 idle · 2 submitted"). It is announced only when it changes. A table in a live region would be read out every 3 s and drown the screen reader. Status is a word in a badge, never colour alone.
    - **Clocks.** Log times come from the candidate's browser and "now" from the server, so the two should share a clock: one machine, or machines on the same network time. A large difference would skew time left and idle.
42. **Reading speed, chosen by the student (11 Dec 2026).** Screen-reader users often listen far faster than a default voice. "Faster", "slower" and "normal speed" (in Hindi तेज़ बोलो, धीरे बोलो, सामान्य गति), the `-` and `=` keys, and two on-screen buttons step through 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5 and 3 times.
    - **Applied on playback, not requested from Sarvam.** Audio is always fetched at Sarvam's normal pace and played with `playbackRate`, with `preservesPitch` on. Cached and pre-recorded audio therefore works at every speed, and a speed change costs no credits. The browser voice uses its own rate.
    - **Kept with the session**, so it survives a refresh. The confirmation is spoken at the new speed. The ends say so: "This is the fastest speed, 3 times."
    - **Checked in three browsers.** A Playwright test plays a recorded phrase at 1 and 2 times in Chromium, Firefox and WebKit: the faster run must take under 75% of the time, and pitch preservation must be on.
    - **Key terms re-checked.** Adding "faster", "slower" and "normal speed" to the command key terms could change recognition, as happened with "redo" (#32). All 78 recorded clips were sent to Sarvam again: commands 53 of 53, 0 wrong destructive actions, dictation error rates unchanged (GOLDEN_REPORT.md).
43. **Objective questions: true or false, multiple choice, fill in the blank (11 Dec 2026).** Papers often mix these with written answers. The owner also asked for a safeguard: a student must not be able to say "option A" and then the words of option D, leaving an answer that could be read either way.
    - **Fixed rules, no language model** (`shared/objective.ts`). True or false accepts exactly one of true or false (or सही, गलत), with only harmless words around it ("it is", "the statement is"). Any other word, including "not", means nothing is recorded. Multiple choice accepts "option X", a bare letter when that is the whole answer, the letter with that option's own words, or one option's words alone when they match only that option. Refused: two different letters; a letter with another option's words (a conflict, named aloud); a letter with words that are no option's.
    - **What Saaras returns was checked first.** Sarvam's voices said 36 answers in English and Hindi. "Option A" to "option D" came back exactly, with and without key terms. A bare "A" once came back as "Of." and is therefore not accepted, and "ट्रू" once came back as "2". Hindi "विकल्प क/ख/ग/घ" and "ऑप्शन बी" came back exactly. Those transcripts are unit tests.
    - **Taken through the same path as dictation.** Audio is saved before it is transcribed, the answer goes into the undo history and the answer record, and listening stops by itself once an answer is taken. Buttons and typed text go through the same rules.
    - **Answer record.** The digest now covers the choice and the blanks. Written answers keep the same digest form as before, so earlier records still verify.
    - **Key terms re-checked.** "blank" was added to the command key terms. All 78 recorded clips were sent again: commands 53 of 53, 0 wrong destructive actions.
    - **Limits.** Options are lettered A to E. There is no answer key or automatic marking in this prototype, because an answer key in the student's browser could be read. Fill-in-the-blank words are taken as said, without checking them.
44. **Hold to talk, for noisy rooms (11 Dec 2026).** Listening for pauses (voice-activity detection) works in a quiet room. In an exam hall it can pick up other voices, and it takes a moment to start. With **Hold Space to talk**, saved with the session, Space records for exactly as long as it is held. It uses the command recorder, not the voice detector: 16 kHz audio with half a second of pre-roll, covering only the quiet time since Swarlekh last spoke. On release the clip goes through the normal piece path: saved first, transcribed, read back. A hold over 25 seconds is cut, and recording carries straight on, because Sarvam takes up to 30 seconds per request. On-screen, the same button works by holding the pointer or Enter. Losing focus mid-hold ends the clip, so the microphone is never left open. Checked in Chromium with its fake microphone: one 1.5-second hold gave one clip with pre-roll, transcribed and read back.
45. **A quiet sound while the voice is recorded (11 Dec 2026).** A blind student cannot see the "Listening" pill. The owner asked for a pulsing sound rather than beeping, which distracts.
    - **Choosing it.** Six candidates were synthesised; none were downloaded, so there are no licence questions. The owner chose a soft two-note pad (C3, G3, C4), then asked for its swells to be spread out and the volume cut to 25%. It now swells once every 4 seconds and falls to 35% between swells, never to silence. Its peak is about −34 dBFS.
    - **The level cannot be changed.** It is a constant in `web/src/speech/sounds.ts` with no setting, by the owner's decision. The computer's own volume still applies, as it does to every sound.
    - **When it plays.** Exactly while the engine's state is "listening": after Space, or while Space is held in hold-to-talk. It stops while Swarlekh speaks, while C is held for a command, and when recording ends, with a 0.6 s fade in and 0.3 s fade out. The demo plays it too.
    - **It does not disturb recognition.** The microphone already uses the browser's echo cancellation. As a pessimistic check, the sound was mixed straight into the owner's 25 recorded dictation clips, as if the microphone had picked it up with no echo cancellation. Sarvam's transcripts had the same errors as the clean clips: English 2 of 139 words both ways, Hindi 2 of 87 both ways. At four times the level, the counts were English 1 and Hindi 2.
    - **Same in three browsers.** The Web Audio graph was rendered offline in Chromium, Firefox and WebKit: peak −34.6 dBFS, a swell every 4 s, falling to 35% between swells, identical in all three.
46. **Uploading a question paper (11 Dec 2026).** Typing a paper in is slow, and papers arrive as PDF or Word files. The owner suggested an AI-prompt route and asked whether it could be done better. Both routes were built, and both end in the same reviewed paste format.
    - **Read in the browser, no server and no model.** PDF text comes from PDF.js (Apache-2.0, pinned 6.5.438). It is loaded only when a PDF is chosen, and its worker is served from the app, not a CDN, so it works offline. Lines are rebuilt from the text positions (`shared/pdf-lines.ts`). A .docx is unzipped with the browser's own `DecompressionStream`, and Word's automatic numbering, which is not stored as text, is put back. Nothing is uploaded until the supervisor saves the reviewed questions.
    - **Fixed layout rules** (`shared/import.ts`). They remove repeated headers and footers, page numbers, set codes, instructions and section headings. They find questions by number in sequence ("N." for CBSE, "Question N" headings for ICSE). Other rules:
      - Each separately answered part, such as (i) or (a), becomes its own question with the printed label.
      - Options are split from shared lines, and assertion–reason codes printed once are given to each question they cover.
      - A list of items under one set of marks stays one question.
      - Marks are read as "[2]", "(2 marks)" or CBSE's bare trailing number.
      - "OR" and "any one of the following" become a choice group.
    - **Measured on 270 real CBSE and ICSE papers from 2024 to 2026**, kept on the owner's machine and not in the repository. The tests use synthetic papers with the same layout.
      - 63 were refused with a reason: 34 are scanned with no text, and 29 are Hindi or another script, or use fonts whose text cannot be read (for example Kruti Dev).
      - Of the 206 where the paper states its question count or prints "Question N" headings, the importer found exactly questions 1 to N in all 206 (205 before the table and superscript work below).
      - One paper has no stated count to check against.
    - **Why refuse rather than guess.** Hindi taken from these PDFs comes out jumbled, as legacy-font gibberish, or as blank glyphs. Maths symbols are often lost too. A wrong question read confidently to a blind student is worse than no import. Lost symbols are shown as □ and flagged, and a paper that is mostly unreadable is refused.
    - **Review before saving.** Every question gets warnings where needed: a figure or table the student cannot see, unreadable symbols, fewer than 3 options, a leftover heading, very long text. The paper gets a marks total (one per choice group) compared with the stated maximum. A Listen button plays the question exactly as the engine will say it (`shared/describe.ts`).
    - **The AI route** is for scanned and Hindi papers. "Copy prompt" gives a prompt that asks for exactly the paste format, keeps the wording unchanged, and describes figures in words. The prompt's own example is a unit test, so the two cannot drift apart. The page warns that giving a confidential paper to an outside service before the exam can count as a leak.
    - **Edit from the preview (owner's request).** Each question has an Edit button beside Listen. It puts the cursor in the questions box at the end of that question's text, before its marks, so the supervisor can type a description straight away. Nothing is selected, so typing cannot wipe the question. A description written as "[Figure: …]" (the form the AI prompt asks for) clears the figure warning. The warning now fires only when the student is pointed at something they cannot see ("the graph given below", "in the given figure"). It does not fire for a graph described in words ("a graph is plotted with load on the Y-axis") or a request to draw one.
    - **Tables, superscripts and subscripts (owner's request).** A table in a PDF came out as one run-on line ("Substance Lead Aluminium … Specific heat o 0.031 …"). Line rebuilding (`shared/pdf-lines.ts`) now handles two things:
      - **Small raised or lowered text** joins the word it is printed beside: "°C", "JK^-1", "H2O".
      - **Wide gaps** (over 1.5 text heights; word gaps are far smaller even in justified text) become cell breaks.
      The importer then finds tables as runs of rows with three or more short cells. It skips question lines with a label and marks, option lines, and maths. Long first-column labels that wrap above and below their row are put back together. A table with a clear heading row (words over values with numbers) is read by naming each value: "[Table: Substance: Lead, Aluminium. Specific heat capacity (cal/g°C): Lead 0.031, Aluminium 0.21.]". Any other table is read as printed, "Row 1: …, Row 2: …", the way screen readers read tables.
      - **Measured on the same papers:** 62 tables rebuilt cleanly, in 42 papers. 216 tables are marked "[Unreadable table: …]", in 72 papers (two-column runs below included); 207 of those markers are in the imported text, and the rest were in instructions that are cut before question 1. These are the importer's own counts, re-counted over all 270 papers on 11 Dec 2026; they replace earlier figures (104 and 279) that were counted wrongly. The unreadable tables have rows of different lengths, empty cells or lost symbols; they are mostly two-sided accounting statements and matrices. Each one gets a review warning to rewrite it. Reading out a wrong table with confidence would be worse.
      - **Numbering improved as a side effect:** a question that was lost in a bilingual maths paper now comes through, so all 206 checkable papers have exactly questions 1 to N.
      - **Two-column tables are marked, not rebuilt.** Before this they were flattened with no warning. In "match the following" the columns are separate lists, so reading them row by row would suggest pairings that are really the answer. Three or more rows of two short cells are therefore kept as "[Unreadable table: Lungs | Pumps blood. …]" with the rewrite warning. They are mostly frequency tables, accounting entries and matrices; they are part of the 216 above.
      - **Still not detected:** tables printed as pictures, and tables in scanned papers. There is no text to find; the AI-prompt route covers them.
      - The AI prompt asks for tables in the same "[Table: …]" form. Some 2024 ICSE fonts print the rupee sign as a backtick, and it is restored as ₹.
    - **Symbols and units spoken in words.** The voice receives the question text as stored. Spoken and transcribed back with the Sarvam voice, "cal/g°C" came out as "cal by GC". `shared/speech-text.ts` now rewrites questions and options for the voice only; the stored and printed text is unchanged, and students' answers never pass through it:
      - units over units: "calories per gram per degree Celsius", "kilometre per hour", "metre per second squared";
      - degrees, powers ("JK to the power minus 1"), and arrows in equations ("gives");
      - comparison and arithmetic signs ("is greater than or equal to", "plus or minus", "times");
      - ohms and micro-units; common Greek letters, including the maths-font forms PDFs use;
      - a dash between numbers as "to", and between short terms as "minus";
      - □ as "missing symbol".
      Checked by ear the same way: every sample was spoken as intended, for example "2 meter per second squared", "10 microfarad", "V equals epsilon minus I r". The supervisor's Listen button plays the same rewritten text. Chemical formulae are left as written; the voice reads "K C L O 3".
    - **Limits.** Choice groups were read aloud but not enforced when this shipped; #47 adds the student's choice. A passage is read with its first part only. Word numbering styled differently from 1. / (a) / (i), or applied through a paragraph style, is not reproduced.

## 47. Internal choice: the student says which of two questions is marked (owner's request)

Board papers print internal choice as "OR" between two questions, and the student answers one. Swarlekh already linked the pair (#46) and read "answer either this or question 6". It did not stop a student answering both, and it counted the pair as two questions to answer. A sighted student shows the choice by which question they write; a blind student needs a way to say it, and the examiner needs to see it.

- **Nothing is deleted.** Answering both is allowed. Every answer is kept on the sheet, and the choice only says which one is marked. Throwing away a dictated answer because of a choice would be unrecoverable for the student.
- **Which one is marked**, in order:
  1. the question the student chose ("mark question 6", "प्रश्न 6 चुनो", or "mark this question");
  2. if there is no choice and only one of the pair has an answer, that one;
  3. if both have answers and there is no choice, the examiner decides, and the sheet says so.
  A choice counts only if it names a question in the same group, so a stale or edited record cannot point outside the pair.
- **The student hears it.** Choosing says "Question 6 will be marked, not question 5. Your answer to question 5 is kept, but will not be marked. To change this, say mark question 5." Choosing a question with no answer yet adds "Question 6 has no answer yet." Choosing a question that is not part of a choice changes nothing and says so. Each question in a pair now ends with its state ("You have already answered question 5, the other choice. Only one of them will be marked."). The submit summary names any pair answered twice with no choice, or a choice whose question is empty. It does not block submitting; the student has said what they want.
- **Counting.** A pair counts once in "which questions are unanswered" ("2 or 3"), in the submit summary ("You answered 4 of 5 questions"), in the exam room and in the benchmark summary.
- **The examiner sees it.** On the answer sheet each question in a pair has a line: "Chosen by the student to be marked", "Not chosen by the student. Do not mark; the answer is kept for the record", or "Both were answered and the student did not choose. The examiner decides which to mark." The unchosen answer is dimmed, not hidden. On the student screen a box says the same, with a button for pointer or keyboard users.
- **Tamper evidence.** Each choice is a new entry in the answer record's hash chain, and the submit entry covers the choices too. Changing the choice afterwards, in either the session file or the record, is reported in plain words ("The choice between questions 2 and 3 does not match its last recorded version."). Sessions with no choices hash exactly as before, so existing records still verify.
- **Commands.** "mark / choose / select / pick question N", "mark this question", "choose this one"; in Hindi "प्रश्न N चुनो", "सवाल N चुनो", "यह प्रश्न चुनो", "इसे चुनो", plus "चुनिए / चुनें". It needs the same close match as destructive commands, because a misheard choice changes what is marked. It is not treated as destructive, since it removes nothing and can be reversed by choosing again.
- **Checked by ear.** Spoken with the Sarvam voice and transcribed back, "Mark question 3", "Choose question 6", "Select question 12", "Mark this question", "Choose this one", "प्रश्न 3 चुनो", "प्रश्न छह चुनिए" and "यह प्रश्न चुनो" were all matched to the right command, and "Go to question 3" still navigates. "मार्क क्वेश्चन 3" (English said in a Hindi session, written in Devanagari) did not match at first. The words mark, choose, select, this and one were added to the transliteration table, and it now matches.
- **Groups of three or more.** A paper can link more than two alternatives ("A OR B OR C", or "any one of the following" with several parts). Each group still counts once and still has one marked answer. The wording names only the alternatives that were answered and drops "both" when there are more than two (#48).
- **Not done.** "Answer any 3 of 5" (choosing several from a group) is not modelled.

## 48. Pre-demo review: fixes (11 Dec 2026)

Before the finals demo, six independent reviews (answer integrity, speech, server and security, supervisor and import, accessibility with a live walk-through, docs against code) each had their findings checked by a second reviewer who tried to refute them. 45 findings survived. 44 were fixed in these commits; the CSV quoting fix was missed and was done in #49. The student-side and import fixes have unit tests (`tests/unit/review-fixes.test.ts` and the speech and choice tests). The server, Docker and accessibility fixes were checked by hand, not by automated tests. A second review (#49) found that some of these fixes were incomplete or caused new problems.

- **Commands act on the right text.**
  - A replace waiting for "which sentence?" is answered only by the very next reply that is not a command. "Go to question 2" now moves instead of replacing in sentence 2, and new dictation drops the waiting replace.
  - Commands wait for words still being written down before they change anything, whether they come by voice, key or button. X pressed straight after speaking scratches that speech, not the sentence before it (#49 extends this to speech the voice detector has not cut yet).
  - The wait has a limit. Stop, speed, time and help answer at once; reading and moving wait up to 3 s, plus any stop still landing (#49, #51). A change waits up to about 15 s and then says "Your last words are still being written down, so nothing was changed." Before this, one piece that never landed (an outage) silenced every later command, submit included.
- **Nothing changes after submitting.** Keys, commands, typing, the option buttons and the choice button all say "Your paper is submitted, so nothing can be changed now." Reading still works.
- **No double answers after a reconnect.** The "online" retry skips pieces already being transcribed, and a piece is appended at most once.
- **Refused clips.** A clip Sarvam rejects as bad input (400, 413, 415, 422) is retried once, then given up, kept for the supervisor, and the student is asked to say it again. If Sarvam rejects the server's own key, the student is told that, not "connection lost".
- **Multiple choice refuses negation.** "It is not oxygen" was recorded as Oxygen. Now any negative word that is not part of an option's own text ("None of these", "No change") refuses the answer, the same rule as true or false.
- **Time up.** At 0 the student hears "Time is up. Your answers are saved. To hand in your paper, hold C and say submit." Listening stops first. Writing is not locked, because the supervisor decides when papers are collected. The moment is logged ("Time ran out").
- **Smaller replies.** "Undo" straight after a choice explains that undo does not change a choice. "Blank 2" on a written question gets an answer instead of silence. Listening that cannot start says so instead of playing the "on" sound and going quiet.
- **Hearing itself.** Each reply is numbered, and only the latest may end the speaking state. Two quick replies no longer reopen the microphone during the second. Without a key, the browser's own recognition is paused while Swarlekh speaks. In hold to talk, replies and timer announcements wait until Space is released.
- **Hold to talk, C pressed mid-hold.** The words so far become a piece, the command runs, and recording carries on if Space is still held. Before, the whole hold was thrown away.
- **Speech text.**
  - A decimal point no longer splits a sentence for the voice ("Speed 1.25 times" was read "Speed 1. 25 times").
  - A dash is read by what it means: "to" for a range ("20 – 25 words", "1990 – 2000", "Q1 – Q10"), "minus" in a calculation ("Evaluate 5 – 3 × 2"), and otherwise a pause ("Read the passage, it is short"). The true minus sign is always "minus". "x → 0" is "x tends to 0".
  - All demo lines still have their recorded clips; this was checked.
- **Importer.**
  - A bare "either" in a stem ("classify each as either an acid or a base") no longer turns every part into one choice. Only phrases that offer a choice do ("any one", "answer either", "either (a) or (b)").
  - On the 270 papers, this removed false choice groups from 4 papers and changed nothing else. In each of the 4, "either" was inside a passage or extract, and all the parts are to be answered.
  - Typed parts with their own marks ("(a) Define velocity. (2 marks)") are questions, not options. A multiple-choice question whose options look like questions gets a review warning.
  - "(120 words)" alone is a word limit. Hand-typed Hindi papers: "अथवा" (or "या") on its own line links a choice, and "(3 अंक)" are marks.
- **The sheet and the record name questions alike.** Problems in the answer record use the printed label, plus the number the student hears when the two differ ("question 2(b) (said as question 3)"). Headings show the same. Choice wording on the sheet fits groups of any size.
- **Server.**
  - Saves of one session run one at a time with unique temporary files: two saves in the same millisecond could corrupt the file.
  - The supervisor's review no longer moves the session's clock, which could make the student's next save look older and be dropped. Student saves keep the stored review.
  - Session bodies with malformed top-level fields are refused, and one damaged file no longer takes the exam room down. (This checked only the top level; #49 checks each answer and question.)
  - Server errors no longer return file paths.
  - Compressed clips are metered at least by size.
  - A key marked used up after a 402 is checked again every 10 minutes, and re-saving it clears the mark, so a top-up brings speech back without deleting files.
  - The localhost-only key setting also requires a loopback connection. Docker publishes the port on 127.0.0.1 only, so other devices on the network cannot open the app; to share it on a network, change the port line in `docker-compose.yml`.
  - Local-only folders are kept out of the Docker build context.
- **Accessibility.** Focus no longer falls to the page after choosing a question, after Cancel on delete, or when the demo ends. The caption bar can no longer cover the focused control at high zoom; it has a height limit and the page's scroll padding follows it. The student view, demo and New paper reflow at 320 px. Slower and Faster name their keys.
- **Docs.** Corrected: the main screen's limits, the voice model (Bulbul v4 Flash), captions are not a live region, the golden set's scope, the table counts in #46, `SARVAM_CREDITS_START` needed for the estimate and floor, contrast ratios, and what deleting a session removes.

## 49. Second pre-demo review: fixes (11 Dec 2026)

The whole product was reviewed again the same way as #48: six reviews, each finding checked by a second reviewer who tried to refute it. 34 findings survived. 12 were problems caused or left incomplete by the #48 fixes; 22 were older. All are fixed here. The engine, speech, import, summary and room fixes have unit tests in `tests/unit/review2-fixes.test.ts`. The server validation, the page error boundary and the accessibility fixes were checked by hand, in a browser.

- **Commands that decide where the next words go wait for the words before them.** "New paragraph", "new point" and "blank 2" now wait like changes do. Before, the break could land one sentence early, and a fill-in-the-blank answer could go into the wrong blank. Moving between questions and repeating a question wait briefly (up to 3 s), like reading.
- **Moving while the last words land.** The summary is about the question the student was listening on, not the one moved to. A move or other command given while the stop is landing now waits for its summary to be spoken first (#51). If the student has somehow moved already, the summary is shown in the captions ("Question 1: Stopped. You added: …") rather than spoken over the new question, and any problems held back are spoken after the move's reply, named by question. Before, the student was told "Nothing was added" when words had been added.
- **A quick tap of C during hold to talk** could leave Swarlekh recording a command that nothing would end; later dictation went into that recording and was lost. Command mode now starts before anything is awaited, and letting go of C waits for the recording to start.
- **X pressed straight after speaking.** The voice detector waits 0.9 s of silence before it cuts speech into a piece. A command now makes it cut the speech in progress first, so X scratches those words, not the sentence before them. X pressed while Space is held works like C: the words so far become a piece first.
- **Confirming while listening** stops the microphone before the paper is handed in. Nothing said after submitting is added.
- **"Add after sentence N"** remembers its place by sentence, not by count, so a scratch or delete in between no longer shifts it. Words that land after the stop has stopped waiting still go to that place.
- **Replies held back during a command.** Nothing is spoken while C is held (it would be recorded into the command). An objective answer taken meanwhile ("Recorded: option B") is spoken when C is let go, before the command's reply.
- **The reply to "which sentence?"** takes the number after "sentence" ("for sentence 2" is 2, not 4). A noise piece no longer drops the waiting replace, and if new words do drop it, Swarlekh says so instead of going silent.
- **Fill in the blanks:** "scratch that" removes the blank answered last, not the highest-numbered one.
- **Cleanup.** A decimal point ("2.5", "9.8") and abbreviations ("e.g.", "i.e.", "Dr.") no longer end a sentence in the stored answer. Before, "2.5 metres" became two sentences on the sheet. Words said twice in Hindi and other Indian languages ("धीरे धीरे", "बार बार") and English "had had", "that that" and "very very" are kept; a third repeat is still removed.
- **Dashes read aloud.** The #48 rule dropped "minus" in many maths questions and options ("x² – 5x" was read "x squared, 5x"). A dash is now "minus" whenever both sides look like algebra ("3x – 11", "A² – B²", "1/(1 – x)", "ΔH° – TΔS°"), in front of a number after "=", "(", "{" or a comma, and through chains ("2x² – 3x – 5"). "2024 – 25" is "2024 to 25". Prose dashes are still pauses. On the maths papers, the remaining differences from the old rule are garbled PDF text. (#51 narrows this further.)
- **Paste format.** A bare "[2]" makes a lettered line a question part only on the first lettered line. Options such as "A) P[1][1]" stay options, and "[1]" after the last option becomes the question's marks. Before, the #48 rule split real multiple-choice questions in 4 of the 270 papers. "(5 marks) (80 words)" in separate brackets is read in either order. "Q.1" and "1(a) Define …" are read as labels.
- **Uploaded Word and PDF papers.** Options typed "A) …" or "a) …", lower-case options under a stem that shows its marks, and "(a) 5 (b) 6 (c) 7 (d) 8" on one line are read as multiple choice. Before, they were merged into a written question, and number options were taken as marks. On the 270 papers this changed no imported text.
- **New review warnings:** a heading above parts ("Answer the following:"); options run into a written question; and an option that ends with marks or a section heading.
- **Answer sheet.**
  - A recording that was never written down (recognition refused it, or it was still waiting when the paper was collected) is listed under its question, so the examiner can play it. The exam room shows when recognition gives up on a clip.
  - Play beside an objective answer plays the recording behind that answer, after any undo.
  - Listen on a new paper uses the paper's language for text in its script.
  - The CSV export quotes and escapes values properly. This was a #48 finding that was missed.
  - Commands refused after submitting no longer count as corrections.
- **Exam room.** An objective answer reads "Answered question 3: Option B: Carbon dioxide", not "Dictated a piece (answer answer)". Sessions that are not submitted and have had no activity for 6 hours (1 hour if never started) are listed separately as older, not in the live table. Start times from an earlier day show the date.
- **Server.**
  - Sessions and papers are checked down to each answer and question before they are saved, and malformed ones are left out when listed (papers since #51), so one malformed request can no longer blank the supervisor's pages.
  - Every page also has an error boundary: if something cannot be shown, the page says so and gives a way back.
  - A Sarvam outage (5xx) is passed on as 502, and the page treats any 503 that is not about the key as an outage to retry. Before, it told the student the key was not set.
- **Demo.** Stopping the demo ends listening and any command at once, so the page no longer shows Listening with the pulse playing, and no command reply is spoken after the stop.
- **Accessibility.**
  - The caption bar can be reached with the keyboard when it scrolls (Safari).
  - The option buttons keep focus while listening: they are marked unavailable, not disabled. After Undo, focus moves to the message that says what was undone (at once since #51).
  - The settings buttons keep focus while the key is being checked.
  - The supervisor's page no longer scrolls sideways at 200% zoom with a session in the room.
- **Pre-recorded replies.** The fixed replies added in #48 and here were recorded with `npm run audio:pregen`, so they use the same voice without a live request.
- **Docs.** Corrected: the table counts in #46 (62 rebuilt, 216 unreadable, in 72 papers); the claim in #48 that every fix had a test; what waits and what answers at once; what cleanup keeps.


## 50. Arrow keys move between questions (owner's request, 11 Dec 2026)

The left and right arrow keys go to the previous and next question, the same as saying "previous question" or "next question". At the first question, the left arrow changes nothing, and Swarlekh says "There is no question before this one." At the last question, the right arrow changes nothing, and it says "The question paper ends after this question." Voice commands now give the same two replies. Both are pre-recorded in the Sarvam voice.

- **When the keys are ignored:** before Begin, while Space or C is held (that speech belongs to the question it was started on), and while focus is in a text field or the language list, where the arrows move the cursor or the choice.
- **While listening:** moving stops listening first and says what was added, the same as the voice command. On a slow connection the stop can wait up to 15 s for the last words before the move.
- **Other ways in:** the keys are on screen too (Previous question, Next question), and the spoken help mentions them.

## 51. Final review before committing #49 and #50 (11 Dec 2026)

The uncommitted #49 fixes and the #50 arrow keys were reviewed once more in the same way: six reviews, each finding checked by a second reviewer who tried to refute it. 23 findings survived, 16 of them caused by #49 or #50. A follow-up check of those fixes found 7 more problems the fixes themselves caused: dash rules too broad or too narrow, riddles and "Which of the following" questions in the importer, and a sheet stuck on "Loading…" for an unreadable paper. All 30 are fixed here. The engine, speech and import fixes have unit tests in `tests/unit/review2-fixes.test.ts`. The focus fixes and the sheet wording were checked in a browser.

- **A command waits for a stop that is still landing.** This happens when the student presses X straight after saying an option, or presses → straight after letting go of Space or stopping. The stop's summary ("Recorded: option B", "I heard … Nothing was recorded", "Stopped. You added …") is now spoken in full first, then the command acts. Before, X could remove the answer while the last thing spoken was "Recorded: option B", and → cut off or hid question 1's result.
- **Held back during a command.** A stop summary or a problem that came in while C was held is said before the command's reply. Before, it came after it, on the new question. An answer taken during a C press whose command was not heard is now still confirmed.
- **"Stop" said while listening** no longer leaves the voice detector paused while the screen says Listening.
- **Stopping the demo** is silent: nothing already on its way is spoken afterwards.
- **Dashes.**
  - "5 – (–3)" keeps both minuses.
  - Prose and science dashes are pauses again:
    - bonds and graphs: "C – C bond", "V – I graph", "C – Cl";
    - formulas and chemistry: "CH3 – NH2", "–OH group", "butan –2–ol";
    - names: "UK – USA";
    - match lists: "A – 1, B – 2", "C – 1", "(a) – (iii)", "(क) – (ii)".
  - A dash between terms is "minus" in a calculation, or when the whole text is one short expression ("7 – 3x", "√3 – 1", "A – B", "x – 6", "d – a").
  - Number ranges are not minus, even with a unit ("100 – 200", "400 – 700 nm", "pH 6.5 – 7.5"). An amount is a range ("Rs 500 – 600" is "500 to 600"), except in a calculation ("Calculate the loss: ₹ 1200 – 950" is minus).
  - Modulus bars ("| a | – | b |"), "e–y – e–x" and code ("b – = 2;", "p – –") read correctly.
- **Importer.**
  - Lettered lines become options only under a stem whose last sentence asks to choose ("Which gas…?", "Which of the following is…?", "Choose the correct option"), and only when they read as answers: short, with no question mark or full stop, and not an instruction or a riddle line ("I am …"). Not under "Name / Explain / Answer the following", "each" or "any two". "Which" inside a passage does not count.
  - "Name the following: (a) … (b) … (c) …" on one line, "a) … d)" under "Give reasons for the following", and "Choose any two and explain" are one written question again, as before #49.
- **Paste format.** "[n]" after the last option is taken as marks only after a space, and only when no other option ends in a bracketed number. "x[1]" stays an option.
- **Warnings.** "Options run into the question" now fires only when the text asks to choose and the items are short answers. Over the 270 papers it now flags 3 questions, not 832, and it suggests numbering parts 1(a), 1(b) if they are parts.
- **Focus.** When the focused control disappears, focus moves at once to the question, or to the message after Undo. This covers an option button when → changes the question, and Undo once used. It is not pulled back later.
- **Answer sheet wording.** Only recordings that recognition gave up on say "the student was asked to say it again". Recordings still waiting say "the audio is saved".
- **Server.** Malformed paper files are left out of the paper list. Fetching one gives an error that the pages show in words: the answer sheet says the session's paper could not be read and offers the session as a download, and the student page says the paper could not be loaded.
- **Docs.**
  - With the browser's own recognition (no key), X cannot include words the browser has not returned yet.
  - Moving while listening can wait up to 15 s for the stop on a slow connection.
  - #46 now says that 207 of the 216 unreadable-table markers remain in the imported text.


## 52. Blanks written as underscores are read as "dash" (owner's request, 11 Dec 2026)

In an ICSE History and Civics paper, a multiple-choice question with a blank ("The International Court of Justice has ____ judges.") was read aloud as "underscore underscore …". Any run of two or more underscores, spaced or not, is now spoken as "dash". The text on screen and on the answer sheet is unchanged. Fill-in-the-blank questions already name their blanks ("blank 1"). Across the 270 papers, 658 questions contain underscores, and none of them now reads an underscore aloud.


## 53. Natural phrasings for commands, and "Did you mean …?" (live test, 12 Dec 2026)

A live test through Docker had real Sarvam speech saying 50 commands the way a first-time user might. Many safe ones were refused ("skip this question", "what did I write", "how much time do I have", "go back to question 2"). A refusal never changes the answer, but a refusal with no hint leaves the student stuck.

- **More phrasings.** Each one maps to an existing command. None is a new action. They include: skip, go back to question N, read the second sentence, what did I write, how much time do I have, which questions are left, I'm finished (still asks to confirm), never mind, say that again, delete the last line, erase that, a bit faster or slower, and new line.
- **Ordinals only where a number would be risky.** "read the second sentence" and "delete the first sentence" take only ordinal words (first, 2nd, …), so "delete two sentences" can never become "delete sentence 2".
- **"change X to Y"** is now read like "replace X with Y". Quotes and a leading "the word" are dropped. It is not read that way when X is "to", "the", "question", "blank", "next", "previous" or "speed".
- **The refusal names a likely command, but only a safe one.** Key words decide the hint: "minutes" suggests time left, "submit" suggests submit (which still asks to confirm). The reply is: I heard "…". I did not change anything. Did you mean time left? Hold C and say it. Commands that delete or replace are never suggested. When no safe command fits, the reply is the old "Say help for the list of commands." Nothing is ever run from a guess.
- **Swear words in the echo are blanked.** The refusal reads the misheard words back, and one recognition result in the live test held a swear word.
- **Not changed.** The words sent to Sarvam to bias recognition (COMMAND_KEYTERMS), the confidence thresholds, and every documented command. Of the 50 live phrasings, 46 now work. The other four are refused on purpose: "start over" and "clear everything" would wipe work, and "make it bigger" and "pause" are not features. Tests: tests/unit/commands-natural.test.ts (44).


## 54. Second judging pass: safer replace, ordinals, append, and the hold-to-talk checkbox (12 Dec 2026)

A second simulated mentor round ran against the build from #53. These changes come from what it found and what the owner tried.

- **A replace must name a word in the answer.** Under #53, "change it to b" (a student trying to change a multiple-choice answer) was taken as an edit at full confidence, and "replace it with b" already was. Both changed the word "it" in a written answer.
  - Now a replace whose source is it, this, that, everything or similar is refused unless the word is named on purpose ("replace the word it with this", or in quotes).
  - "change … to b" and "change … to true" are refused too: those are answers to a choice question, not edits.
- **"last question" no longer goes back.** It could mean the previous question or the final one, so it is refused with "Did you mean go to question, and its number?"
- **New phrasings.** Each one maps to an existing command:
  - "go to the second question" (ordinals only)
  - "read question 3" (going to a question reads it aloud)
  - "I want to go to question 4"
  - "erase sentence 2" and "scratch sentence 3", which keep the stricter bar for commands that delete
  - "yes submit" and "confirm submit", which confirm (submitting still needs "submit" first)
  - Hindi समय कितना है (time left) and पूर्ववत करो (undo)
- **Multiple choice by position.** "the second one", "option two" and "the third option" are accepted.
  - An ordinal on its own counts only when it is not a word in any option. With options "First law, Second law", "the first one" is refused rather than guessed.
  - Negation is still refused ("not the second one").
- **Append (new command).** The owner said "Append carbon dioxide at the end of line 1" and it was refused: there was no command for adding words to an existing sentence. ("add after sentence N" places the next dictation as a new sentence.)
  - Now "append X at the end of line N", "add X to sentence N", "add X at the end of the second sentence", "add X to the end of my answer" and "वाक्य N के अंत में X जोड़ो" all work.
  - The words go in exactly as said, before the full stop, and the new sentence is read back. A spoken "comma" at the start becomes a comma. No other punctuation is added.
  - The added words are a new part with no recording behind them, so the answer sheet does not play an old clip for words that were not in it. Undo reverses it.
  - "add it to line 1" is refused.
  - The spoken help and the README list it, and the help audio was regenerated.
- **Hold-to-talk checkbox.** The page treated every input as a text field, so Space on the focused "Hold Space to talk" checkbox unticked it instead of starting dictation. Only typed inputs, text areas, selects and editable text keep the keys now. A browser test that failed before the fix passes after it.
- **Not changed.** COMMAND_KEYTERMS and the thresholds. Tests: tests/unit/commands-natural.test.ts, tests/unit/objective-ordinal.test.ts, and the checkbox test in tests/e2e/slice.spec.ts.


## 55. "replace X with Y in sentence N" (third judging pass, 13 Dec 2026)

"replace water with juice in sentence 1" wrote "juice in sentence 1" into the answer. The app itself asks for a sentence number when a word appears more than once, so this is a phrasing students will use.

- **How it is parsed now.** A replace that ends with "in", "of" or "on" followed by a sentence or line and its number names that sentence. The number can be a digit, a number word, an ordinal ("in the second sentence") or "the last sentence". The same works with the qualifier after the old word ("replace water in sentence 2 with juice").
- **Only that sentence changes,** and the changed sentence is read back.
- **Nothing changes in these cases,** and the app says so:
  - the sentence does not contain the word;
  - the sentence does not exist ("There is no sentence 9 …").
- **Unchanged.** Without a number the words are kept as said ("replace pen with pen holder in line"). Every other replace, in English and Hindi, parses as before. Tests are in tests/unit/commands-natural.test.ts.


## 56. "read the options", and two options named by their words (13 Dec 2026, between evaluation visits)

- **"read the options"**, "what are the options", "read the choices" and Hindi "विकल्प पढ़ो" now re-read the question. A multiple-choice question is always read with its options. Before, these were refused.
- **Naming two options by their words is refused.** "carbon dioxide and oxygen" was recorded as option C, which broke the "exactly one answer" rule (#43).
  - Now, once one option is picked, the leftover words are checked. If they name at least half of another option, nothing is recorded and the student hears "I heard more than one option".
  - One option with extra words is still accepted ("carbon dioxide gas", "it is carbon dioxide"). So is an option that itself names two things ("Both oxygen and nitrogen"), and so are options that share words ("Carbon dioxide" when "Sulphur dioxide" is also an option).
