# Artboard titles and keys in Paper and Draftroom, 2026-12-27

This comparison continues [text, sizing and inspector](2026-12-27-text-sizing-and-inspector.md). It covers renaming an artboard on the canvas and moving between artboards with N and Shift+N.

## Setup

- Paper: the web editor in Chrome 159 on macOS. The editor shows no version number.
- Draftroom: the `paper-comparisons` branch in Chromium 158 on Linux.
- Fixture: several frames on one page, some in the same row and some a few pixels apart in height.
- Actions: real clicks and key presses, then a reading of the selection, the zoom and the position of the view.

## Different before, now the same

| Topic                               | Paper                                                                | Draftroom before                 |
| ----------------------------------- | -------------------------------------------------------------------- | -------------------------------- |
| Escape while renaming on the canvas | Keeps the typed name                                                 | Went back to the old name        |
| Order of N and Shift+N              | Rows from the top down, then left to right                           | The order of the layer list      |
| First press with a layer selected   | Goes to that layer's own artboard, in either direction               | Went to the next or previous one |
| First press with nothing selected   | Goes to the first artboard, in either direction, and selects nothing | Selected the first or last one   |
| Press after moving the view         | Starts over with the rules above                                     | Continued from the selection     |

## The same

- The artboard is fitted in the view with the same margins.
- The keys start again at the other end after the last artboard.

## Kept different

- In the inspector's name field, which Paper does not have, Escape still restores the old name. Every other inspector field works that way.
- Tops within 16 pixels of each other count as one row. Paper's limit was measured as about 16 pixels, not exactly.
