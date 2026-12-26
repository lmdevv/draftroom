# Pasting a real Figma copy, 2026-12-26

Earlier tests used generated clipboard data. This check used a copy from Figma's own editor and pasted it into both Paper and Draftroom.

## Setup

- Figma: the web editor in Chrome 159 on macOS, a new file with original shapes.
- Paper: the web editor in the same browser. The editor shows no version number.
- Draftroom: the `paper-parity` branch in Chromium on Linux.
- Fixture: one 395 × 295 frame with a stroked rectangle, a rotated and rounded rectangle with a drop shadow, an ellipse with a linear gradient, a five-point star, a triangle, a line, an arrow, a curved pen path, a union of a square and a circle, text with one bold word, and an auto layout component with one instance.
- Actions: select the frame in Figma, copy, paste the same data on an empty page in Paper and in Draftroom, then compare the canvases, the layer lists and the inspector values.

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

## Paper and Draftroom

| Item                                             | Paper                                  | Draftroom                                |
| ------------------------------------------------ | -------------------------------------- | ---------------------------------------- |
| Names, nesting, position, size, rotation, radius | Kept                                   | Same values                              |
| Fill, stroke, opacity, gradient, shadow          | Kept                                   | Same result                              |
| Auto layout                                      | Row, gap 20, padding 10, hug both ways | Same values                              |
| Text                                             | Editable, Inter, 12 px, one bold word  | Same                                     |
| Size of the bold word                            | Larger than in Figma                   | 12 px, as in Figma                       |
| Star, polygon, line, pen path                    | A frame that holds vector artwork      | One path layer                           |
| Combined shape                                   | Left out without a message             | A group with the same look               |
| Arrowhead                                        | Left out without a message             | Drawn                                    |
| Component and instance                           | Plain frames without a message         | Plain frames. The import says so         |
| Images                                           | Asks to connect a Figma account        | Asks for a Figma token that is not saved |

Draftroom follows Figma where Paper loses something.

## Still different from Figma

- Components and instances arrive as plain frames.
- Subtract, intersect and exclude keep their pieces as a group and are not cut out.
- Filled arrowheads, other end shapes and rounded corners on stars and polygons are left out.

The import names each of these in its message.

Not checked with a real copy: images, masks, variables and the Figma desktop app. Paper's image dialog was closed with **Paste without images**.
