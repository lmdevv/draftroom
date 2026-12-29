# Text editing and pictures in Paper and Draftroom, 2026-12-27

This comparison covers undo inside the text editor, text shortcuts, the style of pasted words, the size of pasted pictures and double-clicks on resize handles. It does not cover every criterion of any one scenario, so no scenario is marked verified from it.

## Setup

- Paper: the web editor in Chrome on macOS. The editor shows no version number.
- Draftroom: the `paper-comparisons` branch in Chromium on Linux.
- Fixture: original words, shapes and a plain test picture on an empty page at 100%.
- Actions: the same keys, clicks and paste events. The paste events were made inside the page, so the system clipboard took no part.

## Different before, now the same

| Action                                     | Paper                                                                       | Draftroom before                                  |
| ------------------------------------------ | --------------------------------------------------------------------------- | ------------------------------------------------- |
| Undo while editing text                    | Goes back one burst of typing. A pause of about a second starts a new burst | The browser's own undo, which stopped at a format |
| Undo a color or a bold word while editing  | Takes back the format and keeps the editor open                             | Not possible                                      |
| Undo after leaving the text                | The whole edit is one step                                                  | The same                                          |
| Strike through                             | Command+Shift+S and Command+Shift+X                                         | Only Command+Shift+S                              |
| Paste words after selecting another text   | The new text has that text's font, size and weight                          | Always Inter, 600, 16 px                          |
| Paste a 160 × 90 picture on a sharp screen | 80 × 45, the size it had on the screen. On a normal screen it is 160 × 90   | 160 × 90 on every screen                          |

## Already the same

- The shortcuts for font size, weight, letter spacing, line height, italic and alignment.
- Bold on text of weight 600 makes it 400.
- A pasted picture lands in the middle of the view and a dropped one at the pointer. Both take the name of the file.
- A double-click on an edge handle fits the layer in that direction, and on a corner in both. With Option it fills the parent in the same directions.

## Not compared

- The font menu, because Chrome first asks for access to local fonts.
- Links inside text, animated pictures and pictures from a camera.
- Undo after a second person changed the same text.

The tests are in [rich-text.spec.ts](../../apps/editor/e2e/rich-text.spec.ts), [text-history.test.ts](../../apps/editor/src/text-history.test.ts), [paste.spec.ts](../../apps/editor/e2e/paste.spec.ts) and [canvas-parity.spec.ts](../../apps/editor/e2e/canvas-parity.spec.ts).
