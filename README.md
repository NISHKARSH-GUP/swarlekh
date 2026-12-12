# Swarlekh

Swarlekh is a writing tool you never have to look at, built first for blind and low-vision students writing exam answers. It reads each question aloud, takes the answer by dictation, and lets the student review and correct it entirely by voice.

It never writes, rewords or improves the student's answer. There is no language model anywhere in the answer path. It records, reads back, and edits only through fixed commands. That is what makes it safe to use in an exam.

Built for Scaler × Wispr Flow "Build for Bharat", Round 2 (theme: inclusive education).

**Live:** https://swarlekh.onrender.com. To hear the whole loop without a microphone, choose **Watch the demo**. On the live site, speech uses the creator's Sarvam key. You can switch to your own key on the Speech key page; it is kept only in your browser tab.

## Why

- Students who cannot write by hand depend on human scribes. They often have to find one themselves, and scribes are scarce, especially in regional languages.
- A 2013 study of blind users (Azenkot & Lee, ASSETS) found speech input about 5× faster than an on-screen keyboard. About 80% of that time, though, went on editing recognition errors. Swarlekh is built around this unsolved part: editing without the screen.

## Run it

```sh
docker compose up
```

Open http://localhost:3000. It starts with no `.env` file and no API keys. To see the whole loop without a microphone or a key, click **Watch the demo** on the main screen. Swarlekh's lines in the demo are pre-recorded in the Sarvam voice (`npm run audio:demo` re-records them), so it sounds the same with or without a key.

| Page | Path |
|---|---|
| Main screen | `/` |
| Scripted demo (no microphone, no key) | `/demo` |
| Student view | `/write` |
| Supervisor: papers, sessions, answer sheets | `/supervisor` |
| Speech key: paste your own Sarvam key | `/settings` |

### Speech key (optional)

Voice input and the Sarvam voice need a [Sarvam AI](https://dashboard.sarvam.ai) API key. Speech is billed to that key's account. This repository contains no key. There are three ways to add one:

- **In your browser tab (works on a hosted copy too):** open `/settings` and use **Use your own key in this tab**. The key is checked with one short Sarvam request and kept only in that tab's session storage. The browser deletes it when the tab closes. It is sent with each speech request to the Swarlekh server, which passes it to Sarvam for that request only and neither stores nor logs it. Each visitor's speech uses their own account.
- **Saved on your own server:** open http://localhost:3000/settings, paste the key under **Or save a key on this computer's server** and press **Check and save on server**. It takes effect at once, with no restart. The key goes to the Swarlekh server on your own computer, which tests it with one short Sarvam request. It is then saved in that server's data volume (`data/settings.json`, readable only by the server's user). The page shows only the last four characters. The key can be set or removed only from the computer running Swarlekh: the request must be addressed to `localhost` and arrive over a loopback connection. Docker hides the real address, so there `docker-compose.yml` publishes the port on 127.0.0.1 only and other devices cannot open the app at all. If you change that line to share the app on a network, only trust that network: in Docker the check then rests on the `Host` header, which a device on the network can fake. Set `ALLOW_REMOTE_SETTINGS=1` to lift the check.
- **Hosted demo with the creator's key:** set the key as a secret environment variable on the host with `SARVAM_KEY_IS_SHARED=1` (see `.env.example`).
  - Pages say speech uses the creator's key and never show any part of it.
  - Set `SARVAM_CREDITS_START` to the account's balance at deploy time. `/settings` then shows the estimated credits left. Sarvam has no balance API, so spend is counted at Sarvam's published prices. Only the server's key is counted, never a visitor's. Without `SARVAM_CREDITS_START` there is no estimate.
  - There are no per-visitor or daily limits. The key is used until its balance is empty. Then visitors are asked to add their own key or type. You can optionally set a floor (`SARVAM_CREDITS_FLOOR`); it needs `SARVAM_CREDITS_START` too.
  - When Sarvam reports the balance empty (402), the key is checked again every 10 minutes, so a top-up brings speech back without a restart.
  - A visitor's own key overrides the creator's for their tab only.
  - Never commit a key to the repository: a public repo or image would expose it to anyone.
- **In `.env`:** if more than one key is set, Swarlekh uses the key in the tab first, then the key saved on the server, then `.env`.

  ```sh
  cp .env.example .env      # then set SARVAM_API_KEY=...
  docker compose up -d --build --force-recreate
  ```

The key stays on the server and never reaches the browser. Without a key, the app falls back in this order:

1. **Sarvam** (key set): Saaras v4 for recognition and Bulbul v4 Flash for the voice.
2. **The browser's own speech recognition**, only where it works. Swarlekh judges this by behaviour, not by whether the feature exists. Firefox lacks it. Brave and some Chromium builds expose it but never return text. If Swarlekh's own pause detector hears speech and the browser returns nothing within 8 seconds, it moves to the next step and says so aloud. This mode keeps no audio.
3. **Typed input.** The student types the answer and commands. Read-back uses the browser voice.

The screen always says which step is active. A missing key shows a "Speech key not set" notice instead of an error.

## Keyboard

The student never needs the screen. Every key also has an on-screen button. Single-key shortcuts are turned off while focus is in a text field.

| Key | Action |
|---|---|
| `Space` | Begin (first press), then start or stop listening |
| Hold `C` | Speak one command, release to send |
| `←` / `→` | Previous / next question (at the first or last question, Swarlekh says there is no question to move to) |
| `-` / `=` | Read slower / faster |
| `X` | Scratch that (delete the last captured piece) |
| `Esc` | Stop speech immediately |
| `H` or `F1` | Spoken help |

Defaults live in [`web/src/config/keys.ts`](web/src/config/keys.ts). Browsers cannot capture the Fn key.

## How listening works

- **Toggle, not hold.** Audio is cut at natural pauses: 900 ms of silence, measured with the Silero voice activity detector, which runs in the browser from bundled files. A piece is cut regardless after 25 seconds.
- **Each piece is saved before it is transcribed.** The audio goes to the browser's storage and the server first, then to recognition. After recognition, the text is cleaned and added to the answer. If the connection drops, the audio waits in a queue and is retried, and nothing is lost.
- **No speech while listening.** A soft tick marks each captured piece. When listening stops, Swarlekh reads back what was just added. Recognition is paused while Swarlekh speaks, so it never hears itself.
- **Three distinct sounds** mark listening on, listening off and piece captured.
- **Cleanup is deterministic and never rephrases.** It collapses immediately repeated words ("the the"), but keeps a word said twice in Hindi and other Indian languages ("धीरे धीरे") and English "had had" or "very very". It drops standalone hesitation sounds (um, uh, erm), trims, and splits sentences on `. ? !` and the danda `।`, but not at a decimal point ("2.5") or an abbreviation such as "e.g.".

## Commands

Commands are recognised in English in every session, and also in Hindi when the answer language is Hindi. Unclear input is never guessed. Swarlekh says what it heard, does nothing, and offers help. Destructive commands need a closer match than other commands. Each one says what was removed, and undo always works (100 steps).

| Group | Say |
|---|---|
| Navigate | next question · previous question · go to question 3 · repeat the question |
| Review | read my answer · read sentence 2 · read the last sentence · read from sentence 2 · read that back · spell *word* |
| Edit | scratch that · delete sentence 2 · delete the last sentence · replace *X* with *Y* · add *X* to the end of sentence 2 (or append) · add after sentence 2 · new paragraph · new point · undo · redo (or "put it back") |
| Status | time left · word count · which questions are unanswered |
| Choice | mark question 6 · mark this question (when a paper says "answer either this or question 6") |
| Finish | submit (spoken summary), then confirm or cancel |
| Help | help · what can I say |
| Voice | faster · slower · normal speed (also the `-` and `=` keys) |

- **Mishearings are tolerated.** The matcher handles number words, ordinals and homophones such as "to/too" for 2 and "for" for 4, plus near-miss spellings. All of these are checked against what the recogniser actually returned, not against assumed text.
- **"Replace X with Y" when X occurs more than once** does nothing yet. Swarlekh says how many times X appears and asks which sentence.
- **After a replace**, Swarlekh reads the changed sentence back, so a misheard new word is caught immediately.
- **Commands wait for the last words.** A command that changes the answer, or decides where the next words go (new paragraph, new point, blank 2), waits until the words just spoken are written down. This includes the X key and the on-screen buttons. With Sarvam recognition it also includes speech not yet cut into a piece; with the browser's own recognition (no key), words the browser has not returned yet are not included. If that takes too long (a lost connection), it changes nothing and says so. Reading and moving wait up to 3 s for the last words, and a command given while a stop is still landing waits for its summary ("Stopped. You added …") first. Moving while listening stops listening first, which can take up to 15 s more on a slow connection. Stop, speed, time and help answer at once.
- **After submitting**, nothing can change the answers; Swarlekh says so. Reading still works.
- **When time is up**, Swarlekh says so at once, stops listening and tells the student how to hand in. Writing is not locked, because the supervisor decides when papers are collected, and the log shows when time ran out.

**In Hindi** (when the answer language is Hindi; English commands keep working):

| Group | Say |
|---|---|
| Navigate | अगला प्रश्न · पिछला प्रश्न · प्रश्न 3 पर जाओ · प्रश्न दोहराओ |
| Review | मेरा उत्तर पढ़ो · वाक्य 2 पढ़ो (or दूसरा वाक्य पढ़ो) · आखिरी वाक्य पढ़ो · वाक्य 2 से पढ़ो |
| Edit | मिटा दो · वाक्य 2 हटाओ · आखिरी वाक्य हटाओ · *X* की जगह *Y* लिखो · वाक्य 2 के बाद जोड़ो · नया अनुच्छेद · नया बिंदु · वापस करो (undo) · फिर से करो (redo) |
| Status | कितना समय बचा है · कितने शब्द · कौन से सवाल बाकी हैं |
| Choice | प्रश्न 6 चुनो · यह प्रश्न चुनो |
| Finish | जमा करो, then हां or नहीं |
| Help | मदद (the list is read in Hindi) |
| Voice | तेज़ बोलो · धीरे बोलो · सामान्य गति |

Replies other than help are still spoken in English.

## Knowing the microphone is on

While the student's voice is being recorded, whether listening after Space or holding Space, a very quiet sound plays: a soft two-note chord that swells once every four seconds and never goes silent. It stops while Swarlekh speaks, while a command is held, and as soon as recording ends. The level is fixed in the code at about −34 dBFS at its peak, and nothing in the app can raise it. It is a quiet extra for centres whose computers have speakers. The rising and falling tones when listening starts and stops are still there.

## Noisy rooms: hold to talk

By default Swarlekh listens after Space and cuts pieces at pauses. In a noisy room, tick **Hold Space to talk** on the writing screen. Then it records only while Space is held, with the same half-second pre-roll as commands, so other voices between answers are never picked up and the first word is kept. Letting go sends the clip like any other piece: saved first, then transcribed, then read back. Holds longer than 25 seconds are cut into pieces automatically, without a gap in recording.

## Question types

A paper can mix written questions with true or false, multiple choice and fill in the blank. The supervisor pastes the paper as it is, and the type is found from the text: `True or false: …`, blanks written as `______`, and options on the lines under a question as `A) …`, `B) …`. A built-in practice paper, *Class 10 Science, mixed question types*, has one of each.

| Type | Swarlekh reads | The student says | Accepted only if |
|---|---|---|---|
| True or false | the statement, then "say true or false" | "true", "it is false", "सही", "गलत" | exactly one of true or false, nothing else (so "not true" is refused) |
| Multiple choice | the question and every option | "option C", "C", "option C, carbon dioxide", "विकल्प ग" | one option is named, and any words said are that option's words |
| Fill in the blank | the sentence, saying "blank" where it is | the words for the blank | (blanks fill in order; "blank 2" chooses one) |

- **Refused answers record nothing.** Swarlekh says what it heard and why. "Option A, carbon dioxide" when carbon dioxide is option C gives: *You said option A, but "Carbon dioxide" is option C. Nothing was recorded. Say just one option.* Two different options ("option A or option C") are refused in the same way. That way the answer sheet never holds an answer the student did not clearly give.
- **Listening stops by itself** once an answer is taken, and the answer is read back ("Recorded: option C, Carbon dioxide."). Saying a new answer changes it. "Scratch that" removes it, and undo brings it back.
- **The supervisor's sheet** shows every option with the chosen one marked in words, plus the recording behind the answer. Objective answers are covered by the answer record.
- **Typing or a pointer** goes through the same rules, with on-screen buttons for true or false and for the options.

## Uploading a paper

On **New paper**, the supervisor can upload the question paper as a PDF or Word (.docx) file instead of typing it. The file is read in the browser and is not sent anywhere. Swarlekh turns it into the question format below, fills in the title and duration, and shows a preview to check before saving:

- **Question numbers as printed** ("1(iii)", "15(c)(ii)"), read aloud with each question.
- **Multiple-choice options**, including assertion–reason codes printed once for several questions.
- **Marks and word limits.**
- **"OR" choices**, linked so the student hears "answer either this or question 6", and says which one is marked (see Internal choice).
- **Tables** rebuilt as text the student can follow by ear, such as "[Table: Substance: Lead, Iron. Specific heat capacity: Lead 0.031, Iron 0.115.]". A table that can't be read reliably is marked for the supervisor to rewrite.
- **Warnings** for figures the student cannot see, symbols that could not be read, too few options and leftover headings.
- **A Listen button** that plays each question exactly as the student will hear it.

It is built for English-medium CBSE and ICSE layouts. Scanned papers, and papers in Hindi or other scripts, are refused with the reason instead of being guessed at.

For those, **Or use an AI assistant** gives a prompt to paste into ChatGPT, Claude or Gemini with the paper. The assistant's reply is pasted back into the questions box and checked the same way. It reformats the paper only; students' answers never go near a language model. The page warns not to give a confidential paper to an outside service before the exam unless the board allows it. (DECISIONS #46)

## Internal choice

When a paper prints "OR" between two questions, the student answers one. Answering both is allowed and nothing is deleted; the student says which one is marked: "mark question 6", "mark this question", or in Hindi "प्रश्न 6 चुनो". Swarlekh replies "Question 6 will be marked, not question 5. Your answer to question 5 is kept, but will not be marked."

- With no choice, the one answered question is marked. If both are answered and none is chosen, the examiner decides, and the submit summary warns the student first.
- A pair counts as one question in "which questions are unanswered", the submit summary and the exam room.
- The answer sheet says, for each question of the pair, whether it was chosen, not chosen (do not mark) or left to the examiner. The choice is in the answer record, so a changed choice shows as a problem. (DECISIONS #47)

## Languages

The dropdown lists the 11 languages that have both Sarvam recognition and a Sarvam voice.

| Language | Status |
|---|---|
| English, Hindi | Tested |
| Bengali, Gujarati, Kannada, Malayalam, Marathi, Odia, Punjabi, Tamil, Telugu | Available, not yet tested |

Sentence-level commands work in every language. Replace works in English and Hindi answers; spell works in English answers only, and the help says so.

## Supervisor

There is no login in this prototype. Anyone who can reach the server can open `/supervisor`. A supervisor can:

- create a paper (title, language, duration, extra time, and questions with marks and word limits), including from a pasted block with one question per line
- start sessions and list them
- watch the exam room live: every session in progress with its question, words, time left, last activity and a status (writing, idle for over 2 minutes, time up), refreshed every 3 s; an open answer sheet refreshes every 5 s until it is submitted
- open the answer sheet, which has a print stylesheet for saving as PDF; for "OR" questions it says which one the student chose to be marked
- see on the sheet whether the answer record is intact: every change to every answer is chained by SHA-256, and the sheet prints a verification code, or lists each problem in plain words (tamper-evident, not tamper-proof; see DECISIONS #40)
- play the recording behind any sentence
- read the session log: time spent dictating versus reviewing and editing, corrections, words per minute and feedback times
- record uncorrected errors after reading the sheet
- export the benchmark as CSV or the full log as JSON
- delete a session together with its audio

## Evidence

- **Browsers:** tests run in Chromium, Firefox and WebKit (Safari's engine). The microphone path is checked automatically in Chromium and Firefox, and by hand in Safari.
- **CI:** every push runs `docker compose up` on a clean runner with no secrets. It then waits for port 3000, checks the main screen, and runs the unit tests, the demo test, accessibility checks, the fault drills and the walking-slice test. See [`.github/workflows/ci.yml`](.github/workflows/ci.yml).
- **Golden set:** 78 clips (every command of the first release twice, 15 English and 10 Hindi dictation sentences; commands added since, and the Hindi commands, were checked separately with Sarvam's synthetic voices, DECISIONS #39 and #47) went through Sarvam once. The raw responses are saved in `fixtures/responses`, and the tests replay them for free. Results are in [`docs/GOLDEN_REPORT.md`](docs/GOLDEN_REPORT.md). Targets were fixed before measuring:
  - at least 90% of commands matched
  - zero wrong destructive actions
  - 95th-percentile feedback time under 3 s
- **Live latency** ([`docs/LATENCY_REPORT.md`](docs/LATENCY_REPORT.md), reproduce with `node scripts/measure-latency.mjs`): measured through real Sarvam.
  - Command reply 95th percentile 1.8 s.
  - Capture tick 0.9 s after the pause.
  - Dictated text 1.6 s.
  - Sarvam's speed varied between runs. One earlier run had a 19 s worst case for text, and DECISIONS #22 records how the slow tail is handled.
- **Fault drills** (scripted in [`tests/e2e/drills.spec.ts`](tests/e2e/drills.spec.ts)) cover a network cut mid-dictation, a refresh mid-answer, a denied microphone and a missing key. Each one checks that no audio or text is lost.
- **Decisions and trade-offs** are in [`docs/DECISIONS.md`](docs/DECISIONS.md). The design system is in [`DESIGN.md`](DESIGN.md).

To work on the evidence yourself:

```sh
npm ci
npm test                    # unit tests + golden-set replay
npm run build && npm run test:e2e
npm run golden:record       # browser recorder for your own golden-set clips (http://localhost:3300)
npm run golden:transcribe   # sends clips to Sarvam once (needs the key)
npm run golden:report
```

## Known limits

- Voice input needs a Sarvam key and an internet connection. Offline speech models are out of scope.
- So far, testing has used one speaker.
- Commands work in English, and in Hindi in Hindi sessions; other languages use the English commands. Replies are spoken in English except the Hindi help. Hindi commands were checked with Sarvam's synthetic voices (DECISIONS #39), not yet with Hindi-speaking students.
- The browser speech-recognition fallback is checked by behaviour, but it has not been tried in a browser where it actually works.
- There is no login and no proctoring, and no support for maths or diagrams.

## Prior work

- Madras Christian College's in-house "Voice Chat Scribe"
- SARA AI
- older prototypes limited to multiple-choice answers

Swarlekh differs in three ways: it handles long descriptive answers, it supports real eyes-free editing, and it can be self-hosted.

## Privacy: audio

- **Where audio is stored.** Every captured piece is stored on the server that runs Swarlekh (`data/audio/<session>/` in the Docker volume) and in the student's browser (IndexedDB), so that nothing is lost on a bad connection.
- **Sarvam.** Audio is sent to Sarvam only for transcription, through your own server and key.
- **Deleting.** A supervisor can delete a session and all of its audio from the answer sheet. That removes the server's copy and the copy in the supervisor's own browser. The student's browser keeps its own copy (answers and audio) until its site data is cleared, so clear it on shared exam computers. The demo saves nothing.
