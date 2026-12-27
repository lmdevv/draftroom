# Nested layers, the layer list and pages in Paper and Draftroom, 2026-12-27

This comparison covers selecting through nested layers, collapsing the layer list, unlocking, transparent layers, pin lines, page colors and the page list. It does not cover every criterion of any one scenario, so no scenario is marked verified from it.

## Setup

- Paper: the web editor in Chrome on macOS. The editor shows no version number.
- Draftroom: the `paper-comparisons` branch in Chromium on Linux.
- Fixture: a 400 × 300 artboard with a frame, a frame inside it and a rectangle inside that, pasted as the same markup in both.
- Actions: the same clicks and keys, then a reading of the layer list, the selection and the drawn styles.

## Different before, now the same

| Topic                              | Paper                                                                                                       | Draftroom before                           |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Select a layer in a closed branch  | The layer list opens as far as that layer                                                                   | The branch stayed closed, with a dot on it |
| Collapse all with a layer selected | Everything closes except the branch of the selected layer                                                   | Everything closed                          |
| Return to a page                   | The layers that were selected there are selected again                                                      | Nothing was selected                       |
| Lines for pins                     | A dashed line runs from the selected layer to each side it is pinned to. A centered layer has a small cross | Only the menus showed the pins             |
| Drag a page divider                | It moves like a page                                                                                        | Only pages moved                           |
| Right-click a divider              | **Duplicate divider** and **Delete divider**                                                                | Only a remove button                       |
| Fold the page list                 | The heading folds the list and shows the name of the open page                                              | Missing                                    |

## Already the same

- A click selects the child of the artboard. A double-click goes one level deeper, and Command-click selects the innermost layer.
- With **Use deep selection**, one click selects the innermost layer. A click on the empty part of the artboard selects nothing in both modes.
- Command-click on a locked layer selects the closest unlocked layer around it.
- **Unlock all** unlocks every layer in one step.
- A branch closed by hand stays closed while its layer is selected.
- A layer at 0% opacity keeps its outline, handles and size label at full strength.
- The page color and its opacity are two undo steps, and each page has its own.
- Dragging a page moves it in one undo step. A new divider goes below the page that was clicked.
- A double-click on a page name renames it.

## Kept different

- The layer list starts open in Draftroom and closed in Paper.
- Draftroom's page menu also has **Move page up** and **Move page down**, for keyboards.
- Undo in Paper steps through selections and page switches too. In Draftroom it does not, by the owner's choice.

## Not compared

- Trackpad gestures and very long layer lists.
- Pin lines of a layer inside a scrolled frame.

The tests are in [folding.spec.ts](../../apps/editor/e2e/folding.spec.ts), [pages.spec.ts](../../apps/editor/e2e/pages.spec.ts), [flow.spec.ts](../../apps/editor/e2e/flow.spec.ts), [layer-folds.test.ts](../../apps/editor/src/layer-folds.test.ts) and [pin-lines.test.ts](../../apps/editor/src/pin-lines.test.ts).
