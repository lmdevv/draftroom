# Clipboard and layer list in Paper and Draftroom, 2026-12-27

This comparison continues [layout, selection and drawing](2026-12-27-layout-and-drawing.md). It covers where a copy lands, Paste on top, Paste to replace, clicks in the layer list and Copy as PNG.

## Setup

- Paper: the web editor in Chrome 159 on macOS. The editor shows no version number.
- Draftroom: the `paper-comparisons` branch in Chromium 158 on Linux.
- Fixture: new frames, stacks, rectangles, ellipses and text on an empty page at 100% zoom.
- Actions: scripts sent copy, cut, paste and click events, then read each layer's box, parent, order and selection. The clipboard was replaced inside the page, so the system clipboard took no part.

## Different before, now the same

### Where a copy goes

| Selected when pasting                             | Paper                                                                                          | Draftroom before                                   |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Nothing                                           | The page, in front                                                                             | The same                                           |
| One other frame                                   | Inside it, in front                                                                            | The same                                           |
| Any other layer                                   | The same parent, right after that layer                                                        | The same parent, in front of everything            |
| A top-level frame with the size of the copied one | The page, in the first free place to the right of the original, 20 px past anything in the way | 20 px down and right, or inside the selected frame |

### Its position

| Case                                        | Paper                                              | Draftroom before         |
| ------------------------------------------- | -------------------------------------------------- | ------------------------ |
| The copy keeps the parent of the original   | Exactly on the original, even after it moved       | 20 px down and right     |
| The original is out of view, cut or deleted | The middle of the view or of the frame             | 20 px from the selection |
| Another frame                               | The middle of the frame                            | The same                 |
| A layer selected inside another frame       | The middle of that frame                           | 20 px from the selection |
| A stack                                     | The slot after the selected child, or the last one | Always the last one      |
| Several layers                              | They keep their distances and move as one          | The same                 |
| Paste on top and Paste to replace           | The top left corners line up                       | The centers lined up     |

### Clicks in the layer list

| Action                            | Paper                                                      | Draftroom before       |
| --------------------------------- | ---------------------------------------------------------- | ---------------------- |
| Shift+click                       | Adds every row from the last clicked one. It never removes | Toggled one row        |
| Shift+click with nothing selected | Starts from the first row                                  | Selected that row      |
| Command+click                     | Toggles one row                                            | Selected only that row |
| A layer and the frame around it   | Only the frame stays selected                              | Both                   |

## The same

- Copy as PNG makes an image at twice the size, cut to the layer.
- The menu next to Export copies PNG, Tailwind and React.

## Kept different

- A stack child pasted into a free frame lands at 0, 0 in Paper. Draftroom puts it in the middle, like every other layer.
- HTML from another program becomes one text layer in Paper. Draftroom makes editable layers.

## Not measured

- Rotated originals and targets, and a paste from another file onto an artboard of the same size.
- What Paper does with a range when the last clicked row is no longer selected. Draftroom starts from the newest selected row.
