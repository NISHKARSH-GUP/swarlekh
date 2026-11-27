# Tooling

| Tool | Installed? | Why |
|---|---|---|
| Playwright (`@playwright/test`, dev dependency, per-project) | Yes | End-to-end tests, a11y checks (with `@axe-core/playwright`), looking at our own screens. Chromium headless shell downloaded to the Playwright cache. |
| Sarvam docs (docs.sarvam.ai, llms.txt index) | Read only | Verified endpoints and parameters before writing integration code (see DECISIONS #3). |
| Sarvam official skills (github.com/sarvamai/skills) | Not installed | The REST surface we use is small and was verified directly from the API reference; the TTS skill describes Bulbul v3 only. Will revisit if we add streaming. |
| Process frameworks (superpowers, gstack) | Not installed | The brief's build order is already the process. |
| SlopMonster | Pending | To run its checker (not the cleanse step) on the main-screen copy and README. |
