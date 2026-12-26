# Pasting a real Figma copy, 2026-12-26

Earlier tests used generated clipboard data. This check used a copy from Figma's own editor.

## Setup

- Figma: the web editor in Chrome 159 on macOS, a new file with original shapes.
- Draftroom: the `paper-parity` branch in Chromium on Linux.
- Fixture: one 395 × 295 frame with a stroked rectangle, a rotated and rounded rectangle, an ellipse, a five-point star, a triangle, a line, an arrow, a curved pen path, a union of a square and a circle, text with one bold word, and an auto layout component with one instance.
- Actions: select the frame in Figma, copy, paste into an empty Draftroom document, compare the two canvases at 200%.

The copied file is not in the repository because it holds account data. The tests in [figma-outlines.test.ts](../../apps/editor/src/figma-outlines.test.ts) rebuild the same fields with original values.

## Found and fixed

| Item             | Draftroom before                             | Now                                             |
| ---------------- | -------------------------------------------- | ----------------------------------------------- |
| Star, polygon    | Dropped                                      | Editable paths                                  |
| Pie, ring        | Became a full ellipse                        | Editable paths. Tested with generated data only |
| Combined shape   | Pieces moved to the corner of the frame      | A group in the right place with Figma's fill    |
| Line arrow       | No arrowhead                                 | Arrowhead at the marked end                     |
| Line ends        | Always round                                 | Flat, round or square as in Figma               |
| Automatic height | Read as 100% of the font size, 1.5 px higher | Uses the height that Figma measured             |

## Matches

Names, order, nesting, position, size, rotation, radius, stroke, fill, opacity, auto layout direction, gap and padding, the bold word and the curve.

## Still different

- Components and instances arrive as plain frames. The import says so.
- Subtract, intersect and exclude keep their pieces as a group and are not cut out. The import says so.
- Filled arrowheads and other end shapes are left out. The import says so.
- Rounded corners on stars and polygons are left out. The import says so.

Not checked with a real copy: images, gradients, shadows, masks, variables and the desktop app. The same copy was not pasted into Paper.
