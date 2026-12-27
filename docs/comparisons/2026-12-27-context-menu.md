# The right-click menu in Paper and Draftroom, 2026-12-27

Both apps, measured side by side. This report covers the menus on layers, layer rows and the empty canvas.

## Setup

- Paper web app in Chromium, in a scratch file made for this comparison. No other file was opened.
- Draftroom from this branch, in Chromium.
- Layers used: a root frame with two overlapping children, a rectangle, an ellipse, and a selection of several layers.

## Different before, now the same

| Situation                | Paper                                              | Draftroom before                      |
| ------------------------ | -------------------------------------------------- | ------------------------------------- |
| Layers under the pointer | **Select layer** lists them from back to front     | Missing                               |
| A layer inside another   | **Select parent** and **Deselect** at the top      | Only as shortcuts                     |
| A frame without layout   | Says **Add flex layout** and adds it to that frame | Said "Wrap in flex"                   |
| A frame with children    | **Ungroup** in the menu                            | Only as a shortcut                    |
| A root frame             | **Set as file thumbnail**                          | Only in the file dashboard            |
| Any single layer         | **Create component** works on it, in one undo step | Only a frame could become a component |

Draftroom frames a layer that is not a frame and turns that frame into the component. One undo removes both.

## The same

- Copy, copy link, the paste commands, duplicate, copy styles, rename, order, show or hide and lock or unlock.
- Several layers: the copy command names how many are selected, and Rename and Create component are left out.
- A layer row adds **Collapse all** and leaves out the commands that pick another layer.
- The empty canvas offers paste, next and previous artboard, cursor chat and hiding the interface.

## Kept different

- Draftroom also has Cut, Paste styles, Copy as CSS and Copy clone tag in the menu.
- Draftroom says "Clear selection" and "Hide interface". Paper says "Deselect" and "Hide UI".
- **Frame selection** turns a rectangle into a frame in both apps. Paper also turns an ellipse into a frame. Draftroom puts a frame around it, so its round shape is not lost.
- **Set as file thumbnail** is not offered in the desktop app or in a shared room, because their files have no cover.

## Not compared

- The operating system's own menu in Paper's desktop app.
