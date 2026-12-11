# Accessibility evidence

## Automated (runs in CI on every push)

| Check | Where | What it proves |
|---|---|---|
| axe-core, no serious or critical issues | `tests/e2e/container.spec.ts`, `demo.spec.ts`, `supervisor.spec.ts` | Covers the main screen, student view, demo, supervisor list, new paper form and answer sheet. |
| Three browsers | `playwright.config.ts` projects | The screens, demo, keyboard, supervisor, key page and speech capabilities run in Chromium, Firefox and WebKit (Safari's engine). In Chromium and Firefox the microphone path is checked with a fake microphone. WebKit's microphone is checked by hand (row 13 below). |
| Keyboard-only pass | `tests/e2e/keyboard.spec.ts` | Every visible control on every screen is reachable with Tab and shows a focus ring at least 2 px wide. The student loop runs with keys alone: Space, Esc and H work, and typing X or C in a text field does not trigger the shortcuts. |
| No speech while listening | `tests/e2e/drills.spec.ts` (network drill) | While the student is dictating, problems appear as a sound and a caption. They are spoken only after listening stops, so no words are lost. |
| Reduced motion | `web/src/styles/app.css` | All animation is off under `prefers-reduced-motion`. State is still shown by text and icon. |

## Design rules (from DESIGN.md)

- **Contrast:** WCAG AA at minimum. Body text is over 15:1. The app uses one light theme, like an exam paper. Browser zoom and the operating system's high-contrast settings still apply.
- **Colour is never the only signal:** the state pill always shows a word and an icon (Idle ○, Listening ●, Command ◆, Speaking ▶, Submitted ✓). Low time shows the words "Low time". Errors are prefixed with "Problem:".
- **Live regions:** the state pill is `role=status`, so it is announced politely. Captions are not a live region. The tool already speaks every caption itself, and a live region would make a screen reader say it a second time (DECISIONS #7).
- **Exam room (supervisor):** the room table refreshes every 3 s, so it is deliberately not a live region; a screen reader would otherwise read it out every 3 s. Only the one-line count ("3 writing · 1 idle · 2 submitted") is a polite `role=status`, and it is announced only when the counts change. The table keeps its column headers, and each status is a word, not a colour (DECISIONS #41). The open answer sheet refreshes every 5 s without moving focus or clearing what the supervisor is typing.

## VoiceOver pass (manual: to be run by a person)

Use Safari or Chrome on macOS with VoiceOver on (Cmd+F5). Write down a pass or fail and a note for each row.

| # | Step | Expected | Pass? |
|---|---|---|---|
| 1 | Open `/`. Press VO+U, then go to Headings | You hear one h1 ("Write exam answers by voice…") and h2s in reading order | |
| 2 | Tab to "Watch the demo" and activate it | The demo page opens and the "Play the demo" button is announced | |
| 3 | Open `/write?new` and press Space | Swarlekh's own voice reads the introduction and question 1. VoiceOver does not read the same text over it | |
| 4 | Press Space to start listening | VoiceOver announces the status "Listening" once, and the listening-on sound plays | |
| 5 | Dictate two sentences and press Space | The status is "Idle", and Swarlekh reads back what was added | |
| 6 | Hold C, say "read sentence 1", release | You hear that sentence once | |
| 7 | Press Esc while Swarlekh is speaking | Speech stops at once | |
| 8 | Tab through the controls | Each button name includes its key ("Scratch that X"). The answer-language select is announced with its label | |
| 9 | Open "Type instead", type a sentence and press Enter | The sentence is added. Letters typed in the box do not trigger the shortcuts | |
| 10 | Open `/supervisor` and go through the table with VO+arrows | Column headers are announced for each cell | |
| 11 | Open an answer sheet and activate "Play" on a sentence | The recording plays. If there is no audio, the button says "No audio" | |
| 13 | **Safari microphone:** open `/write?new` in Safari, allow the microphone, press Space and dictate two sentences, then hold C and say "read sentence 1" | Both sentences appear and the command works. Playwright's WebKit has no fake microphone, so this is the one browser check done by hand | |
| 12 | Activate "Delete this session and its audio" | A confirmation appears and focus moves to "Yes, delete" | |

Results go here, with the date and the VoiceOver version.
