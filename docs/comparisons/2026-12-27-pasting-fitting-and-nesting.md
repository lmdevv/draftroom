# Pasting, fitting, nesting and spacing in Paper and Draftroom, 2026-12-27

This comparison covers pasted content, fit and fill commands, wrapping, temporary zoom, clipping and dragging layers in and out of artboards. It does not cover every criterion of any one scenario, so no scenario is marked verified from it.

## Setup

- Paper: the web editor in Chrome on macOS, on 2026-12-27. The editor shows no version number.
- Draftroom: the `paper-comparisons` branch in Chromium on Linux.
- Fixture: original shapes and sentences on an empty page, at the same view size and at 100%.
- Actions: paste events with the same contents, the same keys and the same drags. The events were made inside the page, so the system clipboard took no part. The Z key was sent as an event with a real click.

## Already the same

| Action                                                                     | Result in both                                                                  |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Paste an SVG file's text                                                   | One layer named SVG of the drawing's size, in the middle of the view            |
| Paste HTML markup as text                                                  | Editable layers with the same sizes, gaps, padding and wrapping                 |
| Fit content on a free 300 × 200 frame                                      | 120 × 70 around its two children, which stay in place on the page               |
| Fit content on a stack                                                     | 130 × 60, and it keeps fitting                                                  |
| Fill container on a free child                                             | Fills its 300 × 200 frame from corner to corner                                 |
| Fill container on a stack child                                            | 220 × 180: it takes the free length and the full height                         |
| Fit content on a rectangle                                                 | Nothing changes                                                                 |
| Undo after each of these                                                   | One step                                                                        |
| Three 80 px children in a wrapping 200 px stack                            | Two on the first line and one on the second, 108 px high                        |
| Hold Z and click, then add Option                                          | 100% to 200% around the pointer, then back to 100%. The cursor changes for both |
| Drag a rectangle so it overlaps a frame                                    | It joins the frame only when the pointer is inside, not when the layers overlap |
| Drag it inside the frame, undo, and drag it out                            | It keeps its place on the page and leaves the frame. Each drag is one step      |
| Enter, Tab and Escape between a frame and its layers                       | All children, the next child, the frame                                         |
| Align three layers left, right, top, bottom or center, and distribute them | The same positions, to the pixel. One undo step each                            |

## Different before, now the same

| Action                                | Paper                                                                                                       | Draftroom before           |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------- |
| Paste a sentence, an address or lines | One text layer on the page in the middle of the view: Inter, 600, 16 px, black or white, named after itself | Nothing was pasted         |
| Paste words copied from a page        | The same plain text layer, without the page's colors and sizes                                              | A frame with styled layers |
| Drag a padding or gap handle by 11 px | The space changes by 22 px, so the handle stays under the pointer                                           | It changed by 11 px        |
| The same drag with Shift              | The value stops at multiples of 8                                                                           | Shift did nothing          |
| The same drag with Option and Shift   | Both opposite sides, at multiples of 8                                                                      | All four sides             |

The tests are in [paste.spec.ts](../../apps/editor/e2e/paste.spec.ts), [spacing-handles.test.ts](../../apps/editor/src/spacing-handles.test.ts) and [gap-padding-handles.spec.ts](../../apps/editor/e2e/gap-padding-handles.spec.ts).

## Still different

- When copied page content has boxes, pictures or tables, Paper still pastes only its words. Draftroom makes editable layers from it.
- An SVG's parts are rectangles and circles in Paper's layer list. In Draftroom they are paths of the same size and place.

- **Show pixel grid** was on in Paper, but no grid was visible at 1600%, on the page or on a white artboard. Draftroom draws one from 600%.
- Paper's text stroke can sit above or below the fill, its underline color has an opacity, and the count in **Selection colors** selects the layers that use the color. Draftroom lacks these three.

## Not compared

Animated pictures, very large markup, and pasting while a dialog is open.
