# Layout, selection, drawing and text in Paper and Draftroom, 2026-12-27

This comparison continues [the canvas](2026-12-27-canvas.md). It covers stacks, selection, drawing, the order of layers after a drag, text styles and the pen.

## Setup

- Paper: the web editor in Chrome 159 on macOS. The editor shows no version number.
- Draftroom: the `paper-comparisons` branch in Chromium 158 on Linux.
- Fixture: new rectangles, frames, text and paths on an empty page at 100% zoom. Paper's page was dark and Draftroom's was light.
- Actions: one script ran in both editors and read each layer's box, order, selection and CSS from the page. Paper received events made by the script. Drags held Shift, Option or Command through those events.

## Different before, now the same

### Stacks

| Action                                                   | Paper                                                             | Draftroom before            |
| -------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------- |
| Fill on a child of a stack that fits its content         | The stack becomes a fixed size, so the child keeps its room       | The child shrank to nothing |
| Absolute position on a stack child                       | Moves above its siblings, and returns to the flow as the last one | Kept its place              |
| Remove the last child from a stack that fits its content | The stack keeps its size                                          | Shrank to its padding       |
| Shift+A on an empty frame                                | A row that keeps its size, with a gap and padding of 16           | Shrank to its padding       |
| Arrow key along a stack                                  | Moves the child one place                                         | Nothing                     |
| Draw in a stack                                          | The new layer takes the slot where the drag started               | Went to the end             |
| Ungroup                                                  | Works on any frame, and on several at once                        | Worked on groups            |

### Selecting

| Action                                    | Paper                                                            | Draftroom before           |
| ----------------------------------------- | ---------------------------------------------------------------- | -------------------------- |
| Double-click a nested layer               | Opens one level each time. Text is edited once it is selected    | Went straight to the layer |
| Shift with a double-click                 | Adds a nested layer. Nothing happens on one that a click reaches | Always added the layer     |
| Marquee over part of a nested frame       | Selects the nested frame                                         | Selected its children      |
| Command and a drag that starts on a layer | A marquee that selects through frames                            | Moved the layer            |
| Layer list during a marquee               | Follows the drag                                                 | Changed at the end         |
| Tab with nothing selected                 | Selects the first layer                                          | Nothing                    |
| Shift+2 with nothing selected             | Fits everything                                                  | Nothing                    |

### Handles

Distances are screen pixels at any zoom.

| Action                                 | Paper                                                          | Draftroom before                   |
| -------------------------------------- | -------------------------------------------------------------- | ---------------------------------- |
| Where a side resizes                   | Its whole length, 9 px outside and up to 9 px inside           | A 10 px square in the middle       |
| The inside part on a small layer       | An eighth of the layer's width or height                       | A square that shrank               |
| Where a layer rotates                  | A ring from 9 to 15 px outside each corner                     | A knob above the layer             |
| Handles on a layer under 8 px          | None, unless one side is longer                                | Always shown                       |
| Click an edge without moving           | Keeps the selection                                            | The same, on the squares           |
| Click the ring without moving          | Selects what is under it, or nothing                           | Kept the selection                 |
| Double-click a side                    | Fits that side to the content. With Option it fills the parent | Changed both sides                 |
| A layer that hangs out of its frame    | The outline and handles stay whole                             | The frame cut them off             |
| Handles while another tool is active   | None, so a drawing can start at the edge                       | Shown                              |
| An angle after rotating with the mouse | From 0 to 360, with two decimals                               | Negative angles, with all decimals |

### Drawing and dragging

| Action                                | Paper                                                               | Draftroom before         |
| ------------------------------------- | ------------------------------------------------------------------- | ------------------------ |
| Option while drawing                  | Grows from the center                                               | Ignored                  |
| Draw a frame around whole layers      | The frame takes them in and goes to the front                       | Left them outside        |
| Option-drag                           | The copy sits directly above its source, or above the frame it left | Went to the front        |
| Drag a layer out of a frame           | It lands directly above that frame                                  | Went to the front        |
| Swap fill and stroke without a border | The stroke becomes an outline of 1 px                               | Became a border          |
| Arrow key with nothing selected       | Moves the view 20 px, with and without Shift                        | 1 px, or 8 px with Shift |
| Pen path                              | A 1 px line without a fill, butt ends and mitered corners           | 2 px, filled when closed |
| Escape while drawing a path           | Keeps the path                                                      | Discarded it             |

### Text

| Action                  | Paper                                                                                          | Draftroom before      |
| ----------------------- | ---------------------------------------------------------------------------------------------- | --------------------- |
| Automatic line height   | `round(up, 1.2em, 2px)`: 20, 22, 22, 24, 24, 26 and 28 px at sizes 16 to 22                    | 1.25 times the size   |
| Line height shortcut    | 1 px a step, starting at the automatic height                                                  | 0.1 of the size       |
| Command+B               | 700 below a weight of 600, otherwise 400                                                       | 800 below 700         |
| New text                | Copies size, weight, italics, line height, spacing, alignment and color from the last selected | Always the same style |
| Color of the first text | White on a dark background and black on a light one                                            | Black                 |

The color rule is an inference. Paper used black on a white frame after white text, but kept black text on a dark page. Draftroom replaces a copied color only when its contrast with the background is below 1.1.

### Values of a new style

| Action                      | Paper                                                                                               | Draftroom before            |
| --------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------- |
| Add an outline or a border  | 1 px, solid, black                                                                                  | A dark gray                 |
| Add a filter                | The first kind not in use, in menu order: blur 4 px, brightness 150%, contrast 150%, then the rest  | Always a blur of 8 px       |
| Brightness and contrast     | Start at 150%                                                                                       | 120%                        |
| Add a fill                  | An opaque copy of the top color                                                                     | Black at 20%                |
| Turn a color into gradient  | Runs from the color to a shade of it, from top to bottom                                            | To black or white, sideways |
| Turn a fill into an image   | A sample picture, then Replace                                                                      | Opened a file picker        |
| Press + on a border         | Adds top, bottom, left, then right, each a copy of the first. With four sides, joins or splits them | Added all four at once      |
| Turn a gradient into a cone | Starts at 180°                                                                                      | 90°                         |

The first layout guide is a grid of 8 px in `#003880` at 10%, instead of 4 purple columns. Columns and rows start as 12 tracks without a margin and with gutters of 8.

The shade keeps the hue. Its OKLCH lightness is 0.8 times that of a color of 0.5 or more. A darker color gets 1.25 times its lightness, and at least 0.4. A shade outside sRGB becomes the nearest sRGB color of the same hue. 21 colors were measured, and Draftroom is at most 1 of 255 away on each channel.

New shadows already had the same values. The other five filters did too.

Escape now closes one menu level at a time when the mouse opened the submenu. It used to close both, and a second Escape then cleared the selection.

### Pages

| Action             | Paper                                    | Draftroom before                    |
| ------------------ | ---------------------------------------- | ----------------------------------- |
| Add a page         | Its name is selected, ready to type over | The name had to be opened first     |
| Right-click a page | A menu for that page, without opening it | Nothing. Only the open page had one |
| Drag a page        | Moves it                                 | Only Move up and Move down          |

## Already the same

- A new page goes below the open one. Deleting the open page opens the next one, without a question.
- Resizing several layers past each edge, with and without Shift.
- Alignment and distribution snapping: the same positions at 3, 4, 5 and 7 px from an edge or a center. Ctrl turns snapping off.
- A frame made with a click takes in the layers that it covers, like a drawn one.
- Default sizes when a tool is clicked, tiny drags, reverse drags and Shift drags.
- Pressing or releasing Option in the middle of a drag adds or removes the copy.
- Hold Z with a click doubles the zoom, creates nothing and keeps the selection.
- Shift+click adds a layer and removes it again. Command+click selects the innermost layer, also with Shift.
- Rotating in steps of 15° with Shift, alone and as a group.
- Resizing a layer turned by 20° from a side and a corner, with Shift, with Option and past the opposite edge. Sizes were equal and centers were at most 0.3 px apart.
- Distributing layers that start together keeps their order.
- Two digits within half a second set one opacity. Digits 0.9 seconds apart set two. `0 0` sets 0%.
- Hiding, showing, widening and duplicating a stack child.
- Font size, letter spacing, weight, italic, underline, strikethrough and alignment shortcuts.

## Still different

- Paper wraps a pen path in an SVG container of 256 by 256. Draftroom keeps the path as one layer.
- Escape cancels a drag in Draftroom. In Paper, Escape during a scripted Option-drag did not. Draftroom keeps its rule because nothing is lost by it.
- Undo restores a selection as its own step in Paper. The owner decided to keep Draftroom's rule.
- A stack that an agent empties through a hosted server, without a browser, keeps its last saved size. The server cannot measure the size on screen. The same happens when an undo in a shared room empties a stack that another member changed in the meantime.
- Gradients now mix in OKLAB or OKLCH, have midpoints and radial sizes, and can space their stops evenly. Two details differ when the kind changes. Paper remembers the angle and length of the line while a gradient is radial. Draftroom keeps the length and goes back to 180°. When a turned gradient that covers only part of a wide layer becomes radial, its stops keep their positions instead of spreading to 0% and 100%.

## Not compared

- Which filter Paper adds when the used kinds have a gap. Draftroom fills the gap.

- Minimum and maximum sizes on handles, and swapping paints on a layer that already has a border.
- Resizing inside a rotated frame, and a group with rotated layers.
- Drawing inside a grid.
- Whether new text in Paper copies the case, font features or overflow of the last text.
- What Ctrl does during a drag in Paper on Windows. Draftroom treats Ctrl as Command there.
