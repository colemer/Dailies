# Dailies video layout (9:16, 1080x1920)

From Cole's posting template (Dec 31, 2026). The recorder draws the same zones over the camera,
and `edit_day.py` places every overlay inside them. Percentages are of the full frame.

| Zone | Left-Right (x) | Top-Bottom (y) | Pixels at 1080x1920 | Used for |
|---|---|---|---|---|
| Keep clear, top | full width | 0-14% | y 0-269 | nothing |
| Keep clear, bottom | full width | 85.3-100% | y 1638-1920 | nothing |
| Keep clear, right (app buttons) | 93-100% | 40.5-85.3% | x 1004+ | nothing |
| Safe zone | 16-92% | 14.3-82% | x 173-994, y 275-1574 | everything that matters |
| Eyeline | 16-92% | 40% | y 768 | where the eyes sit when filming |
| Text hook | 20.5-88% | 17-24% | x 221-950, y 326-461 | hook headline, CTA box |
| Images, top | 24-89% | 15.3-32.1% | x 259-961, y 294-616 | proof stat labels |
| Captions | 29-87.5% | 58-65% | x 313-945, y 1114-1248 | spoken captions |
| Images, bottom | 21-87.5% | 67-80.5% | x 227-945, y 1286-1546 | proof screenshots |
