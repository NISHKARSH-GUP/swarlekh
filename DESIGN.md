---
name: Swarlekh
description: An answer sheet you never have to look at. A calm, editorial live view for supervisors and examiners; every action works without the screen.
colors:
  light:
    paper: "#F7F4EC"        # page ground, warm exam-paper white
    sheet: "#FFFDF8"        # raised answer sheet
    ink: "#1C1B19"          # body text, 15.7:1 on paper (16.9:1 on sheet)
    ink-muted: "#55524B"    # secondary text, 7.1:1 on paper
    rule: "#D9D3C4"         # ruled lines and borders (decorative only)
    accent: "#2A3F8F"       # ink blue, the one accent, 8.7:1 on paper
    accent-soft: "#E4E8F6"  # accent wash behind the live piece
    danger: "#8E2A1E"       # destructive text, always paired with a word
typography:
  display:
    fontFamily: "'Source Serif 4', Noto Sans <script>, Georgia, serif"
    weights: [500, 600]
    sizes: { hero: 56px, h1: 40px, h2: 28px }
    lineHeight: 1.15
  body:
    fontFamily: "'Atkinson Hyperlegible Next', Noto Sans <script>, system-ui, sans-serif"
    weights: [400, 500, 700]
    sizes: { answer: 22px, base: 18px, small: 15px }
    lineHeight: 1.6
  mono:
    fontFamily: "ui-monospace, 'SF Mono', Menlo, monospace"
    use: key caps, timer digits (tabular-nums)
spacing:
  unit: 8px
  scale: [4, 8, 12, 16, 24, 32, 48, 64, 96]
  measure: 68ch               # max line length for answer text
rounded:
  none: 0
  sm: 4px                     # key caps, inputs
  md: 10px                    # cards, buttons
  pill: 999px                 # state pill
elevation:
  sheet: "0 1px 0 rule, 0 12px 32px -18px rgba(28,27,25,.25)"
  none: flat everywhere else
motion:
  durations: { fast: 120ms, base: 200ms }
  easing: "cubic-bezier(.2,.7,.2,1)"
  reduced: all motion off under prefers-reduced-motion; state changes still shown by text and icon
  pages: cross-document view transition, old page fades up 140 ms, new page rises in 220 ms, brand stays fixed
components:
  state-pill: "pill; icon + word (Idle / Listening / Command / Speaking); listening adds a slow pulse ring"
  sentence: "numbered margin (tabular), answer size text; the live piece sits in accent-soft with a dashed underline"
  caption-bar: "bottom-fixed, sheet ground, ink text, 'Swarlekh said:' label; not a live region (the tool speaks every caption itself)"
  command-chip: "last command heard + result + Undo button"
  key-cap: "mono, 1px rule border, sm radius"
  timer: "mono tabular digits; under 5 minutes shows 'Low time' text, not only colour"
---

# Swarlekh design

## Overview
Swarlekh should look like a well-set exam paper. It has a warm paper ground, a
single answer sheet with ruled margins, numbered sentences, and one ink-blue
accent, the colour of a fountain pen. It should feel calm and quiet. The student
never needs the screen. Sighted supervisors and examiners use it to see exactly
what is happening, so the screen must stay a faithful live view.

## Colours
There is one accent, ink blue. It is used for focus, the live piece, the primary
action and the state pill. Everything else is ink on paper. Danger red appears
only next to a written word ("Deleted"). No state is shown by colour alone:
every state has a word and an icon. All text pairs meet WCAG AA, and most meet
AAA. The app is light only, like an exam paper: dark ink on light paper (DECISIONS #25).

## Typography
- Display type uses Source Serif 4. Answer text and the UI use Atkinson
  Hyperlegible Next, which the Braille Institute designed for low-vision
  readers. Both are SIL OFL 1.1. The Fontshare faces first planned (Gambetta,
  Satoshi) use the ITF Free Font License, whose redistribution terms for a
  self-hosted app were not clear, so they were not bundled.
- Indian scripts fall back to Noto Sans plus the matching Noto Sans <Script>
  family. All fonts are self-hosted with no CDN.
- Answer text is 22px with a line height of 1.6 and a measure of 68ch.
- Sentence numbers use tabular figures in the margin, like a marked script.

## Layout
- **Student view.** The question card sits at the top: question number, marks
  and word limit. The answer sheet below it has a numbered margin. The status
  rail on the right holds the state pill, timer, word count and last command
  with Undo. Below 900px the rail moves above the sheet. The caption bar is
  always at the bottom.
- **Main screen.** The hero has the statement on the left and, on the right, an illustration of how the app works: speech cut at pauses, numbered sentences, and "son" corrected to "sun" by a spoken command. It is drawn in HTML and SVG with real text, and has a text alternative. Below the hero is an editorial single column with these sections: one-line
  statement, Watch the demo, how it works (3 steps), who it is for, honest
  limits, prior work.
- **Supervisor.** A plain table of sessions. The answer sheet has a print
  stylesheet: no chrome, serif, page margins and a header block.

## Elevation and shape
The page is flat. Only the answer sheet is raised, with a hairline and a soft
drop like paper on a desk. Corners are mostly small. The state pill is round.

## Components
- **State pill.** Shows an icon and a word. Listening adds a pulse ring, which
  is off under reduced motion.
- **Sentence row.** Shows a number and the text. The piece being captured
  appears as a pending row reading "listening…" or "transcribing…".
- **Command chip.** Shows what was heard, what happened, and an Undo button.
- **Captions.** Everything Swarlekh says appears as text. The caption region is
  not a live region: Swarlekh speaks every caption itself, and a screen reader
  would say it twice (DECISIONS #7). Errors are prefixed "Problem:".
- **Key caps.** Every shortcut is shown with its key cap on the matching
  on-screen button.

## Do
- Use large type and generous space.
- Use one accent.
- Write words next to icons.
- Use focus rings that are visible: 3px accent with a 2px offset.

## Don't
- Don't use gradients, glass, stock photos or decorative illustration. An illustration is allowed when it explains the mechanism, like the hero's answer-sheet scene.
- Don't use motion that delays input.
- Don't use hype copy.
- Don't use any number we have not measured or sourced.
- Don't use colour-only states.
