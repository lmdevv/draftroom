# Number fields in Paper and Draftroom

- **Date:** 2026-12-26
- **Paper:** web editor at app.paper.design in Chrome 159 on macOS. It shows no version number.
- **Draftroom:** branch `paper-parity` in Chromium 158 on Linux.
- **Fixture:** one new rectangle, 120 by 80, at X 100 and Y 100. No other content.
- **Actions:** click a field, select everything, type the entry and press the key. Read the inspector after each entry. The Draftroom values are checked by [number-fields.spec.ts](../../apps/editor/e2e/number-fields.spec.ts) and [number-entry.test.ts](../../apps/editor/src/number-entry.test.ts).

| Starting value          | Entry                                               | Paper                   | Draftroom                    |
| ----------------------- | --------------------------------------------------- | ----------------------- | ---------------------------- |
| X 100                   | `100+20`, `(10+20)*4`                               | 120                     | 120                          |
| X 100                   | `+10`, then `*2`, then `/2`                         | 110, 220, 110           | the same rule: 110, 220, 110 |
| X 110                   | `-10`                                               | -10                     | -10                          |
| X 120                   | `50%`                                               | 60                      | 60                           |
| X any                   | `120px`                                             | 120                     | 120                          |
| X any                   | `10.456`                                            | 10.46                   | 10.46                        |
| X any                   | empty, `abc`, `x*2`, `2rem`, `10,5`, `1.5e2`, `2^3` | old value               | old value                    |
| X 10                    | Up, then Shift and Up                               | 11, then 19             | 11, then 19                  |
| X any                   | `77` and Escape                                     | 77                      | 77                           |
| X any                   | `88` and Tab                                        | 88, focus moves to Y    | 88, focus moves to Y         |
| Rotation                | `370`, `-45`, `45deg`                               | 10, 315, 45             | 10, 315, 45                  |
| Rotation 1              | Shift and Up                                        | 16                      | 16                           |
| Opacity                 | `150`, `-5`, `50%`, `33.337`                        | 100, 0, 50, 33.3        | 100, 0, 50, 33.3             |
| Opacity 99              | Shift and Down                                      | 89                      | 89                           |
| Radius 15               | `50%`                                               | 7.5                     | 7.5                          |
| Radius                  | `-4`, `9999`                                        | 0, 9999                 | 0, 9999                      |
| Rotation 30             | read X and Y                                        | 128.04, 75.36           | 128.04, 75.36                |
| Rotation 30             | W 200, then H 160                                   | X and Y do not move     | X and Y do not move          |
| Rotation 30, 200 by 160 | rotation 0                                          | X 74.64, Y 114.64       | X 74.64, Y 114.64            |
| Rotation 30             | X `-400`                                            | X -400, Y does not move | X -400, Y does not move      |

A click on a field selects its whole content in both apps. In a selection with different X values, `+10` changes nothing in either app, and a plain number is set on every layer.

## Differences

- Paper accepts a width or height of 0. Draftroom stops at 1.
- Paper shows `°` and `%` inside the field. Draftroom shows them beside it.
- Paper showed 12.350000000000023° after `12.3456`. Draftroom shows 12.35.
- Paper merges some quick changes into one undo step. The owner decided that Draftroom does not.

## Not compared

Arrow keys in a selection with different values, the Shift step of Y, W, H and radius, and number fields outside the layout, blending and radius sections. Draftroom's color channel, breakpoint and nudge fields still use the browser's own number input.
