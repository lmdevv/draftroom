# Inspector, artboard sizes and export in Paper and Draftroom, 2026-12-27

Both apps, measured side by side. Some facts were first noted on 2026-12-26 in the same scratch file.

## Setup

- Paper web app in Chromium on a Mac, in a scratch file made for this comparison. No other file was opened.
- Draftroom from this branch, in Chromium on Linux.
- Values were read from the fields and from the styles on the page. Nothing was exported or copied from Paper in this round.

## Different before, now the same

| Topic                             | Paper                                                                                          | Draftroom before                                     |
| --------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Artboard sizes                    | 53 sizes in seven groups, from phones to social media                                          | 17 sizes, some of them estimates                     |
| Paper sizes                       | A4 is 595 × 842, at 72 points per inch, so a PDF page has the real size                        | 794 × 1123                                           |
| Where a chosen size lands         | At the middle of the view, then right past any artwork in its way with 20 px between           | To the right of everything, at the top of the canvas |
| The view after that               | Moves just enough to leave 30 px, or zooms out when the artboard is too large                  | Always fitted to the artboard                        |
| Give a frame a device size        | The **Layout** heading opens the same sizes. The top left corner stays                         | Missing                                              |
| The turn button                   | A quarter turn counterclockwise. With several layers, each one turns around its own center     | Clockwise, around the shared center                  |
| Strike through a part of the text | Command+Shift+S while editing. It replaces an underline                                        | Only with the toolbar button                         |
| Minimized interface               | The inspector still opens for a selected layer, and a menu beside the file name switches pages | No inspector and no page menu                        |

## The same

- **Fill, border, outline, shadow, inner shadow and filters** are separate sections that start empty. A border adds one side at a time and can be solid, dashed or dotted. Draftroom also has double borders.
- **A new shadow** is 0, 2, 3, 0 in black at 20%, both outside and inside. Its settings offer the box or the drawn shape.
- **Blend modes:** the same 17 for a layer.
- **Corners:** one slider or four fields. The settings switch a rectangle and an ellipse.
- **Export:** a new row is a PNG at 2x with the suffix `@2x` in sRGB. Rows have a scale, a format, a suffix and a color space. Paper offers PNG, JPG, AVIF, WebP and PDF. Draftroom adds SVG.
- **Copy as** PNG, Tailwind and React.
- **Bold on a part of the text** switches between 400 and 700. Italic and underline work on a part as well.
- **Several layers** share one inspector. A dash marks values that differ, and typing a value sets it on every layer.
- **The size label** sits below the selection, shows the shared size of several layers and turns with a rotated layer.
- **Fit content** at the top of Layout.
- **The rotate button of a gradient:** four turns on a rectangle of 101 × 61 gave the same angles and stop positions, within 0.01%.
- **Hiding and minimizing the interface** keeps the artwork at the same place on the screen.

## Kept different

- Draftroom's inspector has its own look, in light colors and with labels where Paper has icons.
- Paper names an artboard "Frame". Draftroom uses the name of the chosen size.
- Draftroom rounds the first place to a whole pixel. Paper can land on half pixels.
- Draftroom can flip layers. Paper shows two flip icons that do nothing in the web app.
- Draftroom has CSS grids. Paper's inspector offers only flex rows and columns, with wrapping.
- Draftroom has fields for a custom artboard size.

## Different, still being built

- Paper has its own color picker, with OKLCH, HSL and RGB fields and three rules for changing the hue. Draftroom opened the browser's basic color box then. It has its own picker now.

## Not measured

- The eyedropper, because the browser draws it outside the page.
- The files that Paper exports. Downloads would land on the owner's computer.
- Paper's video export, which needs a paid plan.
