# End-to-end feedback latency

Measured live on 2026-11-27 against http://localhost:3000 with the real Sarvam provider (recognition and voice). Audio came from recorded clips played into Chromium's fake microphone. Target, fixed before measuring: 95th percentile under 3 s.

| Feedback | Samples | Median | 95th percentile | Worst | |
|---|---|---|---|---|---|
| Dictation: end of speech → capture tick | 16 | 901 ms | 902 ms | 902 ms | meets target |
| Command: C released → reply starts playing | 30 | 257 ms | 1792 ms | 2563 ms | meets target |

Text arrival, which the student hears in the read-back after they stop listening:

| Measure | Samples | Median | 95th percentile | Worst | |
|---|---|---|---|---|---|
| Dictation: end of speech → sentence added | 16 | 1303 ms | 1568 ms | 1568 ms | meets target |

Where the time goes (browser round trip to our server, which calls Sarvam):

| Call | Samples | Median | 95th percentile | Worst |
|---|---|---|---|---|
| Recognition (`/api/stt`) | 46 | 267 ms | 581 ms | 913 ms |
| Voice (`/api/tts`) | 11 | 1740 ms | 2141 ms | 2141 ms |

While dictating, the student's feedback is the capture tick. It plays when the pause detector cuts a piece, after 900 ms of silence. The text arrives later and is read back when listening stops, so its delay depends on Sarvam recognition. The audio is saved first either way. The command figure covers recognition, matching, and fetching and starting the spoken reply.

Reproduce: `node scripts/measure-latency.mjs` with the app running and a key set.
