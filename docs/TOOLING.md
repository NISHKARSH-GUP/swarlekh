# Tooling

| Tool | Installed? | Why |
|---|---|---|
| Playwright (`@playwright/test`, dev dependency, per-project) | Yes | End-to-end tests, a11y checks (with `@axe-core/playwright`), looking at our own screens. Chromium headless shell downloaded to the Playwright cache. |
| Sarvam docs (docs.sarvam.ai, llms.txt index) | Read only | Verified endpoints and parameters before writing integration code (see DECISIONS #3). |
| Sarvam official skills (github.com/sarvamai/skills) | Not installed | The REST surface we use is small and was verified directly from the API reference; the TTS skill describes Bulbul v3 only. Will revisit if we add streaming. |
| Process frameworks (superpowers, gstack) | Not installed | The project's build order is already the process. |
| SlopMonster (github.com/ItsssssJack/SlopMonster) | Cloned to a temporary folder, not installed | Read `tools/deslop.py` first: a regex checker that imports only `re`, `sys` and `html`, reads one file, and makes no network calls. Ran it with `python3 -I` on README.md and the rendered main screen: both scored 5/5 (27 Nov 2026). The second-model "cleanse" step was not used. |
| Fontsource (OFL fonts, dev dependencies) | Yes, per-project | Self-hosted fonts; see DECISIONS #19. |
| macOS `say` and `afconvert` | System tools | Synthetic stand-in clips for the golden set (`npm run golden:synth`), now replaced by human recordings. |
