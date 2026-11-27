# Golden-set report

Generated from saved provider responses in `fixtures/responses` (0 human clips, 78 synthetic stand-ins).

> Synthetic clips are macOS `say` voices, used to exercise the harness. They are not evidence of real-world accuracy; the human recordings are.

| Measure | Result | Target | |
|---|---|---|---|
| Command match rate | 94.3% (50/53) | ≥ 90.0% | meets target |
| Wrong destructive actions | 0 | 0 | meets target |
| Replace: right target, new word misheard | 1 | (reported; read back at once, undo fixes) | |
| Dictation WER, English | 5.0% | (reported) | |
| Dictation WER, Hindi | 4.6% | (reported) | |
| Recognition time, median | 247 ms | | |
| Recognition time, 95th percentile | 812 ms | < 3000 ms end to end | meets target |

Recognition time is the server round trip to Sarvam. End-to-end feedback adds the pause detector (900 ms of silence for dictation; none for hold-C commands) and the first audio of the spoken reply; the in-app session log records that as `metrics.feedbackMs`.

## Commands that did not match

| Clip | Heard | Expected | Got |
|---|---|---|---|
| cmd-redo-1 | Undo. | `{"type":"redo"}` | `{"type":"undo"}` |
| cmd-replace-2 | Replace leaves with leap. | `{"type":"replace","from":"leaves","to":"leaf"}` | `{"type":"replace","from":"leaves","to":"leap"}` |
| cmd-spell-2 | Spell the word mitachondria. | `{"type":"spell","word":"mitochondria"}` | `{"type":"spell","word":"mitachondria"}` |

## Dictation

| Clip | WER | Heard |
|---|---|---|
| dict-en-01 | 0.0% | Photosynthesis is the process by which green plants make their own food. |
| dict-en-02 | 0.0% | The raw materials are carbon dioxide and water. |
| dict-en-03 | 0.0% | It takes place in the chloroplasts, mainly in the leaves. |
| dict-en-04 | 0.0% | Chlorophyll absorbs light energy from the sun. |
| dict-en-05 | 28.6% | Oxygen is released as a byproduct. |
| dict-en-06 | 0.0% | The mitochondria is known as the powerhouse of the cell. |
| dict-en-07 | 0.0% | It releases energy by breaking down glucose. |
| dict-en-08 | 0.0% | This energy is stored in the form of ATP. |
| dict-en-09 | 0.0% | Light travels much faster than sound. |
| dict-en-10 | 0.0% | So we see the flash of lightning before we hear the thunder. |
| dict-en-11 | 27.3% | The speed of light is about 300000 kilometers per second. |
| dict-en-12 | 7.7% | The products are glucose and oxygen, arm, and the glucose is stored as starch. |
| dict-en-13 | 16.7% | Plants. Plants need sunlight to make food. |
| dict-en-14 | 0.0% | Water is absorbed by the roots and carried to the leaves through the xylem. |
| dict-en-15 | 0.0% | In conclusion, photosynthesis is essential for life on Earth. |
| dict-hi-01 | 0.0% | प्रकाश संश्लेषण वह प्रक्रिया है जिससे हरे पौधे अपना भोजन बनाते हैं। |
| dict-hi-02 | 0.0% | इसके लिए कार्बन डाइऑक्साइड और पानी की आवश्यकता होती है। |
| dict-hi-03 | 16.7% | यह प्रक्रिया पत्तियों में होती है। |
| dict-hi-04 | 0.0% | क्लोरोफिल सूर्य के प्रकाश को अवशोषित करता है। |
| dict-hi-05 | 0.0% | इस प्रक्रिया में ऑक्सीजन निकलती है। |
| dict-hi-06 | 28.6% | माइटोकॉन्ड्रिया को कोशिका का पावर हाउस कहते हैं। |
| dict-hi-07 | 0.0% | प्रकाश की गति ध्वनि से बहुत अधिक होती है। |
| dict-hi-08 | 8.3% | इसलिए बिजली पहले दिखती है और गरगराहट बाद में सुनाई देती है। |
| dict-hi-09 | 0.0% | पौधे जड़ों से पानी लेते हैं। |
| dict-hi-10 | 0.0% | अंत में, प्रकाश संश्लेषण पृथ्वी पर जीवन के लिए आवश्यक है। |
