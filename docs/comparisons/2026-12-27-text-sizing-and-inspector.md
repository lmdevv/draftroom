# Text, sizing and inspector in Paper and Draftroom, 2026-12-27

This comparison continues [clipboard and layer list](2026-12-27-clipboard-and-layer-list.md). It covers how text grows and gets its name, Shift+F, size menus, pins, fills, borders and new effects.

## Setup

- Paper: the web editor in Chrome 159 on macOS. The editor shows no version number.
- Draftroom: the `paper-comparisons` branch in Chromium 158 on Linux.
- Fixture: new rectangles, ellipses, frames, stacks and text on an empty page at 100% zoom.
- Actions: scripts drew layers, typed, pressed keys and changed inspector fields, then read each layer's box, name, parent and styles.

## Different before, now the same

| Topic                                   | Paper                                                                                     | Draftroom before             |
| --------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------- |
| Name of a new text layer                | Its first 20 characters, then an ellipsis. It follows the words until someone renames it  | "Text"                       |
| Typing in text that fits its width      | It grows from its aligned edge, so centered text stays centered and right text grows left | Always grew to the right     |
| Typing in bottom-aligned text           | It grows upward                                                                           | Grew downward                |
| Shift+F on one plain rectangle          | The rectangle becomes a frame, in place and with its size, fill and corners               | A new frame around it        |
| Command+Option+G on one rectangle       | A new frame around it                                                                     | The same                     |
| Name of a rectangle that gets a picture | The picture's file name                                                                   | "Rectangle"                  |
| Icons in the layer list                 | A stack shows its direction and a picture shows a picture icon                            | One frame and one shape icon |
| Alignment of a stack                    | A grid of nine cells. A double-click spreads the children out                             | A menu for each axis         |
| Text left empty after editing           | The layer is removed. One undo brings it back                                             | An invisible layer stayed    |

## The same

- Changing the font size keeps the left edge of the text.
- Shift+F wraps a rectangle with a picture, a frame, and any selection of several layers.
- Both offer the same nine filters for a layer and for its backdrop.

## Different, still being built

- Width and height can be relative, as a percentage of the parent.
- A pin can stretch a layer in proportion to its frame.

## Built since

- Every fill except the lowest has its own blend mode.
- One side of a border can be hidden without losing its settings.

## Kept different

- Shift+F turns an ellipse into a frame with round corners of 50% in Paper. A Draftroom frame cannot have elliptical corners, so the ellipse is wrapped.
- Paper rounds the width of fitted text up to a whole pixel. Draftroom keeps the fraction, so the box matches the letters.
- An empty name stays empty in Paper. Draftroom goes back to the last name.
- A picture layer that gets a plain color again is renamed "Rectangle" in Paper. Draftroom keeps the picture's name.
- Draftroom shows the alignment menus below the grid too. They also offer the baseline choices.
- Text inside a component instance can stay empty in Draftroom, because the instance follows its main component's layers.
- Paper draws small icons in the proportions of each rectangle. Draftroom uses one icon.

## Not measured

- The font menu, because Chrome first asks for access to local fonts.
- Text that grows while a second person moves it.
