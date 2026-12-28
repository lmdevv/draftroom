# Progress

Newer sections stand further down. An older section can call something open that a later one closed. The [inventory](parity.json) has the present state. See [release scope](parity.md#version-one).

## Browser canvas

The first working slice supports an editable poster, new documents, nested frames, rectangles, ellipses, text, pan and zoom, selection, dragging, one corner resize handle, numeric properties, layer order, lock and visibility, duplication, undo, redo, autosave and JSON files. The editor stores one document and keeps up to 100 undo steps in memory.

Run `pnpm check` for reproducible checks. See [browser tests](../apps/editor/e2e/editor.spec.ts) and [core tests](../packages/core/src/editor.test.ts).

## Inline text

Double-click a text layer or select it and press Enter. A plain-text editor opens in the transformed layer. Escape, Ctrl or Command with Enter, and clicking elsewhere commit the edit as a single history entry. The browser test exercises focus, clipboard paste, exit and undo.

## History and regression coverage

An Effect SubscriptionRef publishes immutable history snapshots. Browser checks now include multi-layer movement, switching temporarily to the hand tool, wheel and middle-button pan, zoom limits and malformed file imports. The inventory still requires reference comparison for every implemented workflow.

## Frame layout

Freeform frames can switch to a horizontal or vertical stack. CSS flexbox controls spacing, alignment and justification. Drag a child to preview its new slot, then release to reorder its entire subtree in one undo step. Switching back to freeform restores stored positions. Frames support hidden, visible and scrolling overflow. The [browser tests](../apps/editor/e2e/flow.spec.ts) cover reflow, undo, clipping, hit testing, scroll and saved positions. Reference notes confirm freeform defaults and layout modes. Direct comparison remains open.

## Absolute positioning

Choose Absolute on a stack child to keep its current location while adjacent layers reflow. Drag it or use the arrow keys. Horizontal and vertical pins control how it moves or stretches when the parent resizes. The [layout tests](../apps/editor/e2e/flow.spec.ts) check pinning, nested constraints, switching back to flow and one-step undo. [Paper’s build log](https://paper.design/build-log) also describes an absolute placement indicator and preservation of absolute positioning across containers. Draftroom shows a pin in Layers and preserves absolute placement when moving into another stack. This is a documentation comparison. A live comparison is still required.

## Layer hierarchy

Drag a single layer across frames on the canvas or in Layers. A drop on the center of a frame row changes the parent. A drop at a sibling’s edge changes the paint order. Grouping wraps freeform siblings in a transparent frame. The [hierarchy tests](../apps/editor/e2e/hierarchy.spec.ts) check screen position across zoom, rotation and scroll, cycle and lock guards, deletion, undo and reload. Grouping inside stacks and moving multiple layers between parents remain open. Paper comparison is pending.

## Responsive sizing

Fixed keeps the saved dimensions. Hug follows the content of a stack or text layer. Fill divides available space in a stack and uses the parent dimension outside flow. Size limits clamp the result. The [sizing tests](../apps/editor/e2e/sizing.spec.ts) check reflow, inline text, manual resizing, fit, absolute placement, undo and reload. Freeform frames cannot hug positioned children. Live comparison remains open.

[Paper’s build log](https://paper.design/build-log) mentions wrapping selections of flex frames and WebMCP in the browser. Both have separate scenarios in the inventory. Tool availability and exact interaction details need direct comparison.

## Typography and text sizing

Text layers now share typography settings between the canvas and inline editor. The [browser tests](../apps/editor/e2e/typography.spec.ts) use an original mill sign to cover explicit and wrapped lines, truncation without loss, font changes inside a stack, shortcuts, reload and undo. [Paper’s shortcut guide](https://paper.design/docs/support) documents the typography key combinations. The exact step sizes are Draftroom defaults pending comparison. Later sections cover web fonts and formatting selected characters.

## Selection and protection

A marquee previews intersections before release. Shift adds to the selection. Ctrl or Command bypasses groups and can start a marquee in an empty part of a frame. Ctrl or Command with right-click opens a list of overlapping layers. The [selection tests](../apps/editor/e2e/selection.spec.ts) cover cancellation at 125% zoom, keyboard traversal, picking a covered layer, lock and visibility inheritance, nudges and inspector focus. [Geometry tests](../apps/editor/src/marquee.test.ts) cover nested rotation, clipping and scroll. Hit testing uses rectangular layer bounds. Rounded masks and path outlines still need comparison.

[Paper’s support guide](https://paper.design/docs/support) documents deep selection, the layer picker, hierarchy navigation and lock and visibility shortcuts. Live comparison is pending.

## Wrapping and removing flex

Shift+F puts siblings in a transparent frame. Shift+A wraps them in a stack in layer order. Draftroom uses the parent flow or the spread of the selected centers to choose an axis and estimates a uniform gap. Alt+Shift+A removes flex and freezes the current composition. The [wrapping tests](../apps/editor/e2e/wrap.spec.ts) cover nested stacks, changing direction and gap, a rotated pair, fractional positions, scrolling, undo and reload. [Paper’s guide](https://paper.design/docs/support) lists the shortcuts. Compare spacing, axis and order on irregular selections before marking this verified.

## Keyboard movement and resizing

[Paper’s shortcuts](https://paper.design/docs/support) specify one pixel for arrows and eight for Shift+Arrow. The earlier inventory assumed ten for Shift. The [keyboard tests](../apps/editor/e2e/selection.spec.ts) cover both defaults and custom half-pixel and ten-pixel steps. Preferences survive reload independently of document history. Arrow keys pan when nothing is selected. Ctrl or Command with arrows resizes each editable selection from its local top left. [Sizing tests](../apps/editor/e2e/sizing.spec.ts) exercise a constrained Fill child. Compare pan distance, multi-selection resizing and preferences with a live fixture.

## Standalone HTML

Select one editable layer and choose Export HTML. The document includes visible descendants, inline styles, native flex containers and the required Inter styles with their license. It omits editor controls, hidden layers and other branches. The exported root uses the measured width and height.

The [export tests](../apps/editor/e2e/html.spec.ts) open the download offline with JavaScript disabled. The original Night market ticket includes a nested stack, Cyrillic type, an italic caption and a pinned badge. The test checks dimensions at the document origin, then places the page at the same viewport coordinates as the canvas for an exact screenshot comparison. This controls for Chromium antialiasing at curved edges. Other fixtures cover a nested Fill selection at zoom, literal markup, rounded clips, locked children and failed downloads. A live Paper comparison remains open. Grid and JSX are separate work.

The first Vite build loaded 615 kB of export code and font data on any Inter download. Splitting by font style reduced the normal-only export modules to 300 kB before compression. A cold production build check on the starter poster loaded only the normal and shared modules. The browser test also checks that a normal-only selection skips italic assets.

## HTML paste and local import

Paste HTML on the canvas or choose an HTML file in Open. Draftroom reads an inert template and converts supported inline styles into native layers. The entire branch passes document validation before a single undoable insertion. Hidden and locked nodes stay in Layers. Text fields keep their normal paste behavior. Solid borders are optional in version 1. Older documents without borders still load.

The [import tests](../apps/editor/e2e/paste.spec.ts) exercise the original Field pass design, including nested flex, text editing, rounded corners, border changes, undo and reload. They also check rejected trees and omitted external content. The [ticket round trip](../apps/editor/e2e/html.spec.ts) imports a standalone download and edits the resulting stack. [Paper’s paste guide](https://paper.design/docs/paste/html) describes its handling of inline styles and text. Direct comparison is pending. Draftroom does not fetch external images, apply selector rules or preserve mixed inline styles. Complex transforms, unequal padding and gradients still need work.

## Local MCP inspection

The development server lets a local MCP client inspect one enabled browser tab. The [client tests](../apps/editor/e2e/mcp.spec.ts) read the original Agenda stack before and after a text edit and undo. They check the measured Fill width and offset, hidden layers, depth limits, missing IDs, camera zoom and selection. Two simultaneous clients see their own tabs. The tests also check origin rejection and token revocation after disconnect or reload.

The [Paper MCP guide](https://paper.design/docs/mcp) and published tool descriptions informed the tool names. The local implementation serves one Canvas page and follows file changes within the tab. Token bindings, multiple pages, browser-native WebMCP and desktop integration still need work. Direct comparison is pending.

## MCP screenshots and JSX

The [MCP browser tests](../apps/editor/e2e/mcp.spec.ts) request a PNG of the original Day pass stack. Chromium renders the returned image and compares it with the live card without selection handles. The client crops a chip at double size, inspects a nested Fill label, edits text and compiles the updated inline JSX with Vite. Another fixture checks the visible color before and after scrolling and verifies the scroll position. Both tools reject missing targets and descendants of hidden frames.

The image renderer shares the standalone HTML layout and font embedding. It caps output at 16,777,216 pixels and 16,384 pixels per side. The JSX snippet expects the project to supply the fonts. Direct Paper comparison remains open.

## Inspector downloads

Select an editable layer and scroll to Export for PNG, JPEG, WebP, React TSX or HTML. [Paper’s build log](https://paper.design/build-log) records a 2× default, size and scale presets, and WebP and AVIF options. Draftroom starts at 2× and offers 1× and 3×. JPEG uses a white background. PNG and WebP keep transparent corners. The same surface limits apply as for MCP screenshots. Later sections cover AVIF, target dimensions, image fills and effects.

The [browser tests](../apps/editor/e2e/export.spec.ts) decode the Canal pass downloads at three scales, check file signatures and pixels, and retry after a format fallback or size error. The React module includes inline styles and the Inter fonts it uses. Vite builds the downloaded file and Chromium renders it offline at the same coordinates as the source. The test compares screenshots and checks escaped text, hidden descendants and layout. The last step in `pnpm check` typechecks the generated file with [the editor settings](../apps/editor/tsconfig.exports.json). This comparison covers Draftroom’s own rendering. A live Paper comparison remains open.

## Clipboard export

The inspector offers Copy React and Copy PNG for one editable layer. Alt or Option with R copies React. The PNG uses the scale from Export. The [clipboard tests](../apps/editor/e2e/export.spec.ts) compile the snippet read from Chromium, check a nested Fill layer’s measured width, and decode a 960 × 384 clipboard image of the Canal pass. They check the ink color, unchanged selection and autosave, and one-step undo of the original import. An HTTP permissions policy blocks clipboard writes in the recovery test. A download still works. [Paper’s build log](https://paper.design/build-log) describes the commands. A direct comparison is pending.

## Tailwind JSX

Use Copy as → Tailwind, Alt or Option with T, the Tailwind TSX download, or `get_jsx` with `styles` set to `tailwind`. All four use the same React properties and CSS units. Inline styles remain the default for the MCP tool. Downloaded components include font data. Snippets expect the host page to supply the fonts.

The [export test](../apps/editor/e2e/export.spec.ts) scans the copied JSX using Tailwind’s scanner and compiles the detected classes with Tailwind 4.3.5. It renders the downloaded module offline with that stylesheet, checking the rotated stamp, border, fractional tracking, italic text and two-line clamp against the canvas. The [MCP test](../apps/editor/e2e/mcp.spec.ts) checks live text, IDs and unsupported style options.

A review of [Paper’s build log](https://paper.design/build-log) added selection-menu copying, file covers and page markers, file management through MCP, agent setup, web snapshots, bulk invitations, Shift+Escape and underline shortcuts. These are documentation findings. Direct comparison and the independent gap review remain open.

## Deselect and underline shortcuts

Shift+Escape clears the [Swatches selection](../apps/editor/e2e/selection.spec.ts) directly. Escape moves up one level. The [mill sign test](../apps/editor/e2e/typography.spec.ts) uses Ctrl+U on two labels and a rectangle. A single undo restores plain text and strikethrough. Redo reapplies both underlines. Meta+U removes one. Inline editing keeps its own keys. These cases follow [Paper’s build log](https://paper.design/build-log) and still need live comparison.

## Canvas copy menu

Right-click a selected layer or its visible contents to copy React, Tailwind or PNG. Ctrl or Command with right-click still opens the layer picker. The menu uses the inspector’s last scale for the tab. Copying does not change the selection or add a history step.

The [Canal pass test](../apps/editor/e2e/export.spec.ts) right-clicks the stamp inside a selected frame. It compares clipboard text for both JSX modes and the encoded PNG bytes with the inspector at 1×. It also exercises Escape, arrow keys, Enter, Alt+T, inline editing, unrelated layers and multiple selections. [Paper’s build log](https://paper.design/build-log) documents the selection menu. A live comparison is pending.

## MCP inventory review

The connected Paper MCP tool list exposed ten workflows that needed separate coverage. The inventory now tracks subtree search, comment review, font lookup, token changes, markup insertion, component modules, component links, working indicators, page management and desktop PDF assembly. This review used tool descriptions. It did not open or modify a team file. These cases need original fixtures and direct comparison.

## File-scoped MCP edits

The local development server now offers seven edit tools behind a separate opt-in. The [SDK tests](../apps/editor/e2e/mcp.spec.ts) create a Harbor artboard and insert a timetable. A two-layer style batch narrows the flag and grows the Fill label from 200 to 236 pixels. Undo restores both layers together. The tests also cover moving, replacing, deleting, reloading and editing text on a second artboard without changing the first. The [style tests](../apps/editor/src/mcp-style.test.ts) cover supported CSS values, layer kinds and sizing limits.

Read-only clients cannot call edit tools. A fresh token grants editing for the current file and expires on file changes, including undo and redo across file boundaries. The tests cover rejected batches, locked descendants, inline typing and pointer conflicts. A lost reply leaves the outcome uncertain. Clients should read back the document before retrying.

Paper MCP tool descriptions informed the command names and inputs. The file is implicit in the Draftroom connection. Text edits accept escaped text and line breaks. HTML uses the existing importer. Direct comparison remains open.

## Multiple pages and MCP search

The [page tests](../apps/editor/e2e/pages.spec.ts) add a Wayfinding page to the sample poster, draw an ellipse, change zoom on both pages, reorder them and compare the downloaded file after reopening. Switching pages clears selection and preserves redo. Undo returns to the page where the edit happened. I inspected the page list and actions menu in Chromium. A keyboard test caught a second focus change after opening the menu. The native dialog now handles initial focus.

Version 2 stores the active page ID and ordered page trees. The [format tests](../packages/core/src/pages.test.ts) migrate a version 1 sheet and reject duplicate IDs and cross-page parents. A browser test confirms unreadable local data survives further editing and a failed import. Each camera lasts for the current session.

The [MCP client tests](../apps/editor/e2e/mcp.spec.ts) search both pages of the Station fixture by layer name, text and saved CSS values. They check literal brackets, wildcards, color opacity, a layer ID that collides with a candidate page root, and a branch that overrides the supplied page. Inspecting the other page’s artboards and fonts leaves the current view intact. Inactive pages use saved sizes. Paper MCP tool descriptions informed these inputs. Direct comparison, component searches and token filters remain open.

## Page organization and recovery

The [page list](../apps/editor/e2e/pages.spec.ts) and MCP now share page icons and dividers. The editor stores optional icons and divider positions in version 2 files. Existing files without those fields still open. The [document tests](../packages/core/src/pages.test.ts) cover consecutive and trailing dividers, ID collisions, invalid positions and choosing a real page after deletion.

The [SDK fixture](../apps/editor/e2e/mcp.spec.ts) keeps FORMA selected at 125% while creating two pages, changing both icons and names and placing a divider between Approved and Canvas. It checks that failed batches leave the file and undo stack intact and that reopening preserves IDs and layer membership. An unchanged update adds no undo step. I inspected the icon picker, reordered page list and selected layer in Chromium. The inputs follow Paper’s connected tool descriptions. Live comparison and file browser covers remain open.

The [recovery test](../apps/editor/e2e/pages.spec.ts) simulates a browser quota error during document writes. The highlighted download action saves the latest three pages, including the new icon and divider. Reloading recovers the previous two pages from local storage. Opening the downloaded copy restores all three and saves normally. I inspected the warning in Chromium.

## Inspect and edit other pages

The [MCP browser tests](../apps/editor/e2e/mcp.spec.ts) build a 360 × 100 ferry pass on Quay while FORMA stays selected at 125% on Canvas. Searching for South pier and changing it to North pier leaves the active canvas pixels, focus and viewport unchanged. Opening Quay produces the same 228 px Fill width, computed styles, JSX, PNG bytes and 2× crop as the offscreen render. I inspected both views in Chromium.

Draftroom uses the canvas renderer for inactive pages and releases its temporary DOM when the request ends. A simulated font failure returns a measurement error for a read. A rename that already succeeded reports missing measurements and remains undoable.

Mixed-page edits share one history step. Tests move Pass to the poster, take Stop out of its flex row and check its world position and width. Moving FORMA to the other page clears its selection. An invalid second move leaves both pages unchanged. These checks cover Draftroom.

## Large MCP tree reads

The [SDK tests](../apps/editor/e2e/mcp.spec.ts) load two seating charts in Chromium. Each chart has one frame and 499 seats. Both fit a 1,000-node summary exactly. Requesting the legend too reports truncation. Starting at the East page root returns 503 entries from East and 497 from West. I inspected the seating chart and legend in the browser.

The tests check the advertised request limits, partial misses, missing-only errors and the shared limit of 500 child entries. The legend includes a line break and a Unicode symbol at character 60. The summary keeps the symbol and marks the cut. The full text remains available through node information.

## Fit the drawing or selection

The [canvas tests](../apps/editor/e2e/editor.spec.ts) open a poster rotated 31 degrees. Shift+2 frames two labels inside its border at 214% in the 1440 × 900 test window. I inspected both selected labels and the zoom controls in Chromium. The test checks equal side margins, Ctrl+0, the selection button, Shift+1, saved data and undo. Other cases cover a scrolled flex container, two visible frames and a distant hidden frame, a tiny selection, text input and an empty page.

The [shortcut guide](https://paper.design/docs/support) and [build log](https://paper.design/build-log) also identify separate workflows for temporary zoom, the pixel grid, pixel snapping, layout guides, hover distances and alignment. The inventory now tracks each one. Compare the page and selection margins, scale limits and empty selection behavior in Paper.

## Pixel grid and high zoom

The [navigation tests](../apps/editor/e2e/navigation.spec.ts) compare the Apricot swatch at 596%, 600% and 625%. At 625% they check 110 consecutive boundaries after panning. Repeating CSS gradients drew adjacent lines at some fractional positions. Draftroom draws one SVG path and rounds the projected positions separately. Intersections have the same color as the lines.

A browser screenshot exposed a selection outline that grew to six screen pixels at 600%. Using a shadow with fractional spread keeps the outline within two pixels in the test. I inspected the swatch and selected type at 625% and 800%. The grid permits dragging at device scale 2. The [SDK test](../apps/editor/e2e/mcp.spec.ts) checks that downloaded PNGs and MCP screenshots each retain identical bytes with the grid on or off.

The [build log](https://paper.design/build-log) also describes hiding the grid while sampling colors and detecting color spaces in the picker. The inventory tracks sampling and color spaces separately.

## Temporary zoom

The [navigation tests](../apps/editor/e2e/navigation.spec.ts) start with FORMA selected and the Rectangle tool active. Holding Z and clicking changes the zoom from 100% to 125% while the same point stays beneath the pointer. Alt reverses that step. Releasing Z restores the drawing cursor. The first undo removes the rectangle drawn afterward. A second test zooms out over a resize handle and verifies that the layer keeps its size.

Chromium on Linux also exercises Ctrl+Space, double clicks, lost focus, inspector typing and modifier release order. Synthetic keyboard events check a logical Z on the physical Y key and Option+Z producing Ω. Native Windows and macOS layouts, including Option combinations on other layouts, need direct comparison. The zoom factors match Draftroom’s existing controls. Compare them against Paper’s [documented temporary zoom](https://paper.design/docs/support).

## Pixel snapping

Use the magnet button or Ctrl or Command with Shift and apostrophe. Snapping starts enabled on reload and works independently of the grid. A drag keeps its initial setting. On a single layer, only the moving axes snap. When you drag a selection, the grabbed layer determines the displacement for every member. Layers in different frames share canvas axes. A drop into another frame uses its local coordinates. The inspector shows up to six decimal places for position and size.

The [snapping tests](../apps/editor/e2e/snapping.spec.ts) use a small frame with two fractional rectangles. At 800% a three-screen-pixel move changes X from 10.25 to 10.625 with snapping off. At 125% a vertical drag changes local X inside a 90° frame. Tests also cover resizing, negative coordinates, a selection spanning two frames, undo, redo and reload. The [geometry tests](../apps/editor/src/pixel-snapping.test.ts) cover minimum dimensions, aspect ratio, limits and rotation. [Paper’s shortcut list](https://paper.design/docs/support) confirms the command. Compare rounding, default state and preference lifetime in a live workspace.

## Hover distances

Select a layer, hold Alt or Option and point to a second layer. The editor uses the same bounds as Zoom to selection. Each label reports a distance along a canvas axis in document pixels. In a rotated frame these axes can differ from the parent’s local axes. The guides sit outside the drawing and disappear on release or loss of focus.

The [measurement tests](../apps/editor/e2e/distances.spec.ts) use two tags separated by 82.5 pixels. They cover pressing Alt before or after hovering, measuring a selection against its frame, scrolling and a 90° rotation at 125% zoom. The [MCP test](../apps/editor/e2e/mcp.spec.ts) compares captures of a complete artboard with the guides visible and hidden.

[Paper’s shortcut guide](https://paper.design/docs/support) describes the hover command. Verify rounding, overlaps and rotated bounds against an original fixture in Paper. The guide also identifies three more cases to compare. The inventory now tracks distribution, deep hover settings and collapsing the layer tree.

## Alignment and distribution

The inspector and keyboard share the same arrangement commands. A single child aligns to the inside of its parent’s border. Siblings use their parent’s axes. A selection in different parents uses canvas axes. Locked layers, hidden branches and children positioned by flex stay out of the calculation. An absolutely positioned child in a stack can still move. Distribution sorts by the leading visual edge and leaves the two outer layers in place. Negative gaps represent overlap. When equal gaps would change the order of the layers, the editor spaces their leading edges evenly.

The [browser fixture](../apps/editor/e2e/arrange.spec.ts) uses a 480 × 320 frame with a four-pixel border. The widths of the three rectangles from left to right are 64, 112 and 80. Horizontal distribution moves the middle rectangle from X 135 to 167, leaving a 75-pixel gap on each side. Compare that with equal center spacing, which would put it at 171. The tests also exercise 90° rotations, unequal heights, a Hug parent, protected branches, inspector focus and document history.

[Paper’s shortcut guide](https://paper.design/docs/support) confirms the commands. Compare the distribution rule, rotated axes, mixed eligibility and parent alignment in a live editor. The guide also identifies separate gaps for stacking shortcuts, interface visibility, paste placement and transferring styles.

## Compact inspector

In Chromium at 900 pixels wide, the Radius input reserved 11 pixels more than it could display when the value was 100. Removing the space for the hidden spinner and tightening the compact field spacing keeps all three digits visible. The [inspector test](../apps/editor/e2e/editor.spec.ts) checks 900 and 720 pixel viewports and increments the value to 101 with the keyboard.

## Stacking order

Brackets move a selection to the front or back. With Ctrl or Command they move each selected run one step. The inspector also offers all four commands. Each parent keeps its own stack. A selection containing a frame and its child moves the frame with its contents. Hidden or locked branches cannot be selected for movement but still occupy their slots. Repeating a command at the boundary leaves undo history alone.

The [Overprint tests](../apps/editor/e2e/order.spec.ts) compare hit testing, tree order and saved data for five overlapping swatches. A second fixture moves layers in two frames with one undo. [Core tests](../packages/core/src/order.test.ts) check protected branches, interleaved input and deep nesting. [Paper’s shortcuts](https://paper.design/docs/support) document the commands. Compare the treatment of protected siblings, the single-step rule and flex children in a live editor.

## Layer tree and renaming

Alt or Option with L closes all branches on this page, including nested and locked frames. Pressing it again keeps them closed. A dot marks each visible closed branch containing a selected layer. Each page keeps its own folds until the file changes. These view changes leave the saved document, canvas position and history alone.

Ctrl or Command with R selects the current layer name in the inspector, even inside a closed branch. Enter and blur commit one edit. Escape or a blank name restores the original. The shortcut requires a single editable selection.

The [Solstice browser tests](../apps/editor/e2e/folding.spec.ts) exercise nested frames, locked descendants, page switches, reused file IDs, editing focus, history and reload. [Paper’s guide](https://paper.design/docs/support) documents both shortcuts. Compare repeat behavior, page retention, selection cues, rename location and blank names in a live editor.

## Interface visibility

Ctrl or Command with period hides the controls and restores the previous view. Shift with period or backslash toggles the sidebars. The minimized view keeps file actions, drawing tools and zoom controls available. It also shows the inspector while a layer is selected and has a page menu, as Paper does. The panel button beside zoom also toggles the sidebars. Each change compensates for the measured movement of the canvas origin, including saved page views. Renaming a layer restores the inspector.

The [interface tests](../apps/editor/e2e/interface.spec.ts) exercise the poster at 125% zoom, drawing, Tab navigation, typography shortcuts, inline text, page changes and undo. At a 491-pixel viewport, selecting text at 800% zoom shows the grid and selection commands together. Compact spacing keeps the Zoom out button visible. [Paper’s guide](https://paper.design/docs/support) confirms the keys. Compare retained controls, camera placement and the return path from a hidden interface in a live editor.

## Keyboard opacity

The first digit updates the canvas and autosave immediately. A second digit within 750 ms replaces that edit in history when the selection and document revision still match. A single zero restores full opacity. Two zeros make the selection transparent. Numpad digits and physical number keys work alongside zoom shortcuts. The inspector can apply one percentage to mixed selections, skipping protected children and avoiding cumulative opacity on selected descendants.

[Browser tests](../apps/editor/e2e/opacity.spec.ts) cover text and shape opacity, a frame with selected children, mixed values, repeat and delay, undo, reload and keyboard layouts. An [MCP test](../apps/editor/e2e/mcp.spec.ts) inserts a separate client edit between two digits and undoes each change independently. [Paper’s guide](https://paper.design/docs/support) and [build log](https://paper.design/build-log) describe digit entry, zero and keyboard layouts. The pairing interval, double zero and history behavior still need comparison.

## Transparent selection handles

Opacity used to fade selection controls along with the artwork. When the selected layer or a parent has opacity below 100%, the canvas draws the controls above the artwork and uses the original layer ID for resizing. The outline follows measured frame layout and scrolling.

The [selection tests](../apps/editor/e2e/transparent-selection.spec.ts) compare painted outline pixels before and after setting the title to zero opacity, resize the transparent title, undo and check its PNG. The Tickets fixture clips a rotated child in a scrolling translucent frame at 125% zoom. The Relay fixture exercises a Fill child next to a fixed sibling. Compare with original fixtures in Paper.

## Solid paint swaps and text outlines

Shift+X and the inspector exchange solid fill and stroke on each editable selection root in one undo step. Hidden strokes keep their widths without adding frame insets. Text stores a separate glyph outline so imported box borders survive. Earlier documents load with no glyph outline and their existing borders enabled.

The [Poolside tests](../apps/editor/e2e/paints.spec.ts) exercise mixed and locked selections, repeated swaps, zero and hidden paints, text editing, reload and offline HTML. The [MCP test](../apps/editor/e2e/mcp.spec.ts) reads and searches outlined text, restores a hidden fill and undoes both edits. [Paper’s shortcuts](https://paper.design/docs/support) and [build log](https://paper.design/build-log) confirm the shortcut and text stroke controls. Compare the one-pixel default, disabled paints, wrapping and clipping directly. Stacked paints remain open.

## Outlined HTML layers

The clipboard, Open and MCP share a text paint resolver. The [paste tests](../apps/editor/e2e/paste.spec.ts) exercise inherited outlines, currentColor, relative widths, transparent fills and stroke resets. The [Night market round trip](../apps/editor/e2e/html.spec.ts) checks that a bordered title and two unfilled shapes return from a standalone HTML download as editable layers of the original kind. The test fits both views before comparing their artwork pixel for pixel. The [MCP test](../apps/editor/e2e/mcp.spec.ts) inserts outline-only text, replaces it without moving its sibling and undoes each step.

HTML records the layer kind to resolve ambiguous boxes. Ordinary bordered paragraphs still produce wrapping frames. Hidden paint settings need the native document. Compare these cases directly with Paper. [Paper’s HTML guide](https://paper.design/docs/paste/html) also documents cloning a layer by ID, now tracked separately.

## Inline layer cloning

Use **Copy as → Clone tag** to place an HTML reference on the clipboard. Paste, Open and MCP resolve each reference against the current file before committing the edit. Duplicate and cloning share ID remapping. Duplicate preserves the source placement rules, while a clone takes its parent and position from the destination. MCP replacement retains the target’s pins.

The [Schedule and Field pass tests](../apps/editor/e2e/paste.spec.ts) check independent copies, HTML escaping, cross-page references, locked and hidden descendants, failed imports, undo and reload. [MCP tests](../apps/editor/e2e/mcp.spec.ts) cover inactive source pages, replacement from the target itself and adjacent layout. [Paper’s HTML guide](https://paper.design/docs/paste/html) documents cloning by node ID. Compare placement, protected layers and malformed markup directly. Draftroom rejects the full import on an invalid reference.

## Canvas eyedropper

The [Garden tests](../apps/editor/e2e/eyedropper.spec.ts) sample an opaque green leaf at 800% and a rotated, half-opacity leaf over a cream frame. The latter produced the same #8BAC90 as a Chromium screenshot. I inspected the preview, a scrolled swatch at 125% on a double-density display and an outlined title. The tests cover mixed selections, undo, reload, cancellation with the grid disabled and clipboard denial. The [MCP test](../apps/editor/e2e/mcp.spec.ts) checks that edits resume after cancellation.

[Paper’s shortcuts](https://paper.design/docs/support) describe I for fill and hex copy. Its [build log](https://paper.design/build-log) describes grid suppression. Draftroom takes one sRGB snapshot of the visible canvas per activation and limits its backing store to 16 megapixels. The inspector can also target borders and glyph outlines. Compare these destinations, sampling outside artwork, antialiasing and wide color directly.

## Native layer clipboard

Copy and cut put a versioned snapshot of editable branches on the system clipboard. The [transfer tests](../packages/core/src/transfer.test.ts) check schema validation, line endings, pins and protected descendants. The [Bay tests](../apps/editor/e2e/clipboard.spec.ts) paste a pinned pass into a bordered frame, duplicate it, undo, redo and reload. Cut can restore the branch in a new file. A denied write or a selection change during the write leaves the source intact. Text fields and inline editing keep their native clipboard behavior.

I inspected the context menu, the original and pasted passes, and a flex row with two pasted siblings. The tests also compare distances across rotated parents. [Paper’s shortcuts](https://paper.design/docs/support) list copy, cut, paste and duplicate. Compare exact placement, group targets, repeated paste and pin handling with original fixtures. Draftroom centers content in a different selected frame and uses the duplicate offset for siblings.

## Keyboard coverage and inventory audit

The [Gallery test](../apps/editor/e2e/flow.spec.ts) checks hit testing outside a rounded frame after Alt or Option with C, ignores repeated presses and input during a drag, then verifies undo, redo and reload. The [group test](../apps/editor/e2e/hierarchy.spec.ts) rotates a group before ungrouping it with Command or Ctrl and Backspace. I inspected the overflow and the two selected children. Name fields keep their own editing shortcuts.

The [Canal pass test](../apps/editor/e2e/export.spec.ts) compares the actual PNG bytes after copying from the inspector, pressing Ctrl+Shift+C on the canvas and pressing Command+Shift+C with the copy menu open. All three used the selected 3× scale. Verify browser shortcut conflicts and multi-selection behavior directly.

[Paper’s shortcut guide](https://paper.design/docs/support) and [build log](https://paper.design/build-log) exposed seven missing scenarios. The inventory now includes keyboard resizing, the personal file dashboard, Safari viewing, image, SVG and GIF creation, and image generation through MCP. Image upload also needs keyboard coverage. Each new scenario remains open. The independent comparison review remains pending.

## Paste on top and paste to replace

The [Mail room tests](../apps/editor/e2e/paste-at.spec.ts) use a stamp with a text child. I inspected the menu, repeated overlays, two replacements, a flex row and a scrolled postcard rotated 18° at 125% zoom. In a freeform frame, both commands center copies on each outer selected layer. In a flex row, an overlay leaves the next item in place and a replacement takes the old slot. Undo reverses all targets in one step. Redo and reload retain the new branches.

The [core tests](../packages/core/src/paste-at.test.ts) check interleaved descendants, deep nesting and protection before insertion. Browser checks include a delayed read, denied access, malformed data, HTML fallback and native name editing. [Paper’s shortcut guide](https://paper.design/docs/support) identifies the commands. Compare exact placement, flex sizing, pins and protected targets on the same original fixture before marking parity verified.

## Fit content and fill container

[Paper’s shortcuts](https://paper.design/docs/support) identify both resize commands. Its [build log](https://paper.design/build-log) also describes double-clicking resize handles, rounded size reporting and cropping images during resize. The inventory now includes those interactions. Image cropping remains open.

The [Night train tests](../apps/editor/e2e/resize-commands.spec.ts) exercise keyboard commands, the inspector and the current corner handle. I inspected the fitted row, multiline text, two Fill layers sharing a row, a pinned layer after its parent grew, a rotated ticket and a scrolled frame. A 167.6 × 82.25 limit displayed as 168 × 82 at 125% zoom. Rotation can put part of an absolute Fill layer outside a clipping parent. Compare placement, constraints and edge handles directly in Paper.

[Freeform geometry tests](../apps/editor/src/fit-frame.test.ts) check rotated envelopes, borders and pinned descendants. Fitting rebases direct children, including hidden ones, and freezes a visible child’s Fill dimension when that axis of the frame changes. In a flex parent the fitted frame retains its slot. A maximum size can keep content scrollable. Repeating Fit leaves history unchanged even when the browser rounds CSS geometry. [Pin tests](../packages/core/src/editor.test.ts) check that a filled axis ignores pin displacement while keeping the stored pin.

## Copy and paste styles

The [Edition browser tests](../apps/editor/e2e/style-transfer.spec.ts) transfer a headline’s styles to “Lima” and a cover’s paint to three different layers at once. I checked the menu, inspector, rotated spine, seal and a frame in a second file. A 5 px stroke obscured the letter interiors. Painting it behind the fill keeps the text legible on the canvas and in [offline HTML](../apps/editor/e2e/paints.spec.ts). The [core tests](../packages/core/src/style-transfer.test.ts) check the clipboard fields, invalid data, protected branches, omitted defaults and repeated pastes.

[Paper’s shortcuts](https://paper.design/docs/support) list Command+Option+C and V. Draftroom also supports Alt+Shift+C and V to preserve Ctrl+Alt+V for vertical distribution. For now, shape borders transfer to glyph outlines. Text layers exchange their box borders and typography separately. Confirm these choices and the handling of effects, sizing and layout in an isolated Paper file.

## Hover and deep selection

On c409af1, hovering Mint highlighted the child but clicking selected Palette. Holding Command with Alt left the measurement at the group. Shift-double-click dropped an unrelated selection. The [Swatches tests](../apps/editor/e2e/selection.spec.ts) now check all three interactions, a rotated frame and a persistent preference. I inspected the outline around Palette, then around Mint. With Sunset selected the 25 px gap to Palette became 135 px horizontally and 40 px vertically to Mint without moving the pointer.

[Paper’s build log](https://paper.design/build-log) describes shallow hover based on the current selection, a file menu preference and Shift-double-click. [Its shortcuts](https://paper.design/docs/support) list Command for direct selection. Draftroom keeps root artboards open and selects a nested container as a unit until the selection includes one of its descendants. The [targeting tests](../apps/editor/src/selection.test.ts) check independent branches and protected ancestors. The toggle lives beside Nudge settings and leaves marquee gestures alone. Compare those choices and modifier behavior in an isolated Paper file.

## Wheel and pinch navigation

On 761587b, sending 10, 20 and 30 px of scroll in one browser task panned by just 30 px. Three pinch deltas totaling −100 px gave 104% instead of 149%. The [browser tests](../apps/editor/e2e/navigation.spec.ts) now check the full 60 px movement and anchored zoom. The [camera tests](../apps/editor/src/wheel.test.ts) also exercise fractional input, mixed sequences and both zoom limits.

[Paper’s build log](https://paper.design/build-log) documents Shift scrolling, wheel zoom and inversion. I inspected the poster at 67% with inversion and the scrolled Weekly frame at 149%. Draftroom defaults to pan. When Scroll to zoom is on, vertical input zooms even on a trackpad. Diagonal input still pans. Inversion only affects unmodified zoom. Chromium wheel events cover the browser path. Compare with a physical trackpad, especially pinch, momentum and browser history gestures, before marking this verified.

## Artboard titles and navigation

On 679c81c, dragging North by its title over South nested the frame inside South. Double-clicking the title only selected the frame. The [Notebook tests](../apps/editor/e2e/artboards.spec.ts) now check that the branch stays at the root, a drag or rename takes one undo, Escape cancels and titles stay out of copied artwork. I inspected the drag, the rename field on a transparent frame and the jump to South at 215%. At 5% zoom the first two chapter titles overlapped by 25 px. They now shorten to fit their frames.

The Artboards menu lists visible top-level frames on the active page, including locked destinations. It uses layer IDs to distinguish duplicate names and reports measured sizes for responsive frames. Opening the list focuses the current artboard or the first entry. A jump fits the rotated bounds immediately and leaves document history alone. Compare title editing, locking, list order and camera transitions in an isolated Paper file.

## Artboard creation

On 4c8bc75, F enabled drawing and left the right panel on canvas settings. [Paper’s shortcuts](https://paper.design/docs/support) document F and the [build log](https://paper.design/build-log) mentions a YouTube thumbnail preset. Draftroom now offers eight sizes in the Frame inspector. The catalog, 1 to 10,000 whole pixel range, placement and automatic zoom are Draftroom choices pending comparison.

I inspected the [preset panel, four artboards at 21% and the 540 × 360 Orchard frame](../apps/editor/e2e/artboard-presets.spec.ts). Changing its fill left the canvas background intact. Reload kept the name and color. The tests also cover undo, nested drawing, keyboard submission and selection inside a rotated frame.

On 2026-12-27 the panel got the 53 sizes that Paper offers, in seven groups. A new artboard starts in the middle of the view and moves right past artwork in its way. **Layout** in the inspector gives an existing frame one of these sizes. The turn button now goes counterclockwise, and each selected layer turns around its own center. See the [comparison](comparisons/2026-12-27-inspector-and-export.md).

The [Greenhouse MCP test](../apps/editor/e2e/mcp.spec.ts) reproduced a collision on an inactive page. Fern had a saved width of 60 but measured 200 × 400 before rotation. At 90° its right edge was 300. The old command placed Maple at x = 100. [Shared placement](../apps/editor/src/artboard.ts) now reserves a 40 px gap and puts it at x = 340. Explicit MCP coordinates still take priority.

## Dragging across artboard edges

On 7bf0433 the [Harbor regression](../apps/editor/e2e/artboard-drop.spec.ts) found zero children after dropping two selected rectangles into an 18° frame. A single rectangle worked. The pointer handler skipped destination checks for multiple layers. The [document command](../packages/core/src/index.ts) now applies all placements together, keeping branches in paint order even when selected in reverse. The [core tests](../packages/core/src/editor.test.ts) cover protected and overlapping branches, cycles and file round trips.

I checked the preview and the committed drop, the clipped edge beside Pier and a frame entering a stack with its inset intact. Snapping the grabbed layer shifts both rectangles together. Their centers stayed 105 px apart. Chromium rounded the vertical difference to about 0.007 px. The test checks both rendered distance and the saved offsets projected onto the frame’s axes.

[Paper’s build log](https://paper.design/build-log) mentions keeping absolute placement in flex and a modifier that prevents changing parents. Draftroom uses Space during a drag. Pressing Space before a drag still pans. Compare the key, mixed selections and the crossing threshold directly in Paper.

## Drag copies and repeated transforms

On c1d38ad, Alt-dragging the tag in [Flags](../apps/editor/e2e/drag-copy.spec.ts) moved it from screen x = 664 to 796 and left only one layer. The preview now keeps the original in place and reuses the same copy IDs through modifier changes and the final drop. Escape leaves the saved file unchanged. One undo removes both copied branches, including hidden children.

I inspected the preview, nested branches, insertion between blue and green siblings and the rotated drop. The tag kept its 5° world angle with a local angle of −20° inside a 25° frame. Repeating a 112 × 36 px offset and 15° turn produced copies at 30° and 45°. Another test caught a repeat reset on pointer down. Moving the selected keyboard duplicate to (105, 26) now puts its successor at (210, 52).

[Paper’s build log](https://paper.design/build-log) describes Alt-drag duplication and repeated rotation. Draftroom returns to moving the originals when Alt is released and resets the repeat offset after selection or parent changes. Compare those decisions directly in Paper.

## Selection handles

In [Petal](../apps/editor/e2e/handles.spec.ts) on eb787c4, moving the only handle by (30, 10) with Alt changed a 160 × 80 rectangle to 190 × 90 and left its origin fixed. The same gesture now gives 220 × 100 with a fixed center. Holding Shift as well gives 220 × 110. [Paper’s build log](https://paper.design/build-log) describes symmetric Option resizing. The round rotation handle, 15° Shift steps and proportional multi-selection corners are Draftroom choices pending live comparison.

I inspected the individual handles, a translucent child in a 90° frame at 125% zoom and two shapes scaled to 150% then rotated together. Their centers remained 240 px apart. The [geometry tests](../apps/editor/src/handle-motion.test.ts) cover a straight vertical Shift drag, group reversal at a minimum width and no change after rounding. Smaller handles keep the center of a 16 × 10 layer available for dragging. Flex layout continues to determine the position of flow children.

## Smart guides and equal spacing

On 3d809cd, dragging the first [Buoys](../apps/editor/e2e/guides.spec.ts) square down 98 px left its top at screen y = 468 and its neighbor at 470. Both now land at 470. I inspected the sibling guides, the intersection of a parent center and sibling edge, and a copy in a rotated frame. Ctrl or Command temporarily restores the unsnapped drag. Undo removes the entire edit. The exported PNG matched the original bytes.

The [spacing checks](../apps/editor/src/equal-gap.test.ts) cover intervening layers, fractional distances and both directions on each axis. The browser showed two 60 px gaps in a row, two 28 px gaps in a column and a 40 px interval repeated by resizing or copying. The original copy source participates in spacing while Alt is down. A repeated duplicate continued the sequence at x = 360.

[Paper’s build log](https://paper.design/build-log) mentions rotated targets and Shift resizing. Draftroom uses a four-screen-pixel range after travel on that axis exceeds four pixels. This leaves fine adjustments available at fractional zoom. Compare the threshold, override, tie handling and labels directly. Guides use the common parent of freeform roots. Mixed-parent selections, reparenting and flex insertion retain their own placement rules.

## Artboard menu after font loading

The full suite caught a clipped focus ring at the end of the artboard menu. Delaying Inter in the [Notebook browser test](../apps/editor/e2e/artboards.spec.ts) reproduced it. The header grew from 22 to 24 px after the list had already scrolled. The last 30 px item lost two pixels at the bottom. The header now reserves its final line height with either font. The test checks full visibility before and after the font loads.

## Artboard layout guides

On 884311b the [Deck fixture](../apps/editor/e2e/layout-guides.spec.ts) had no guide controls. I inspected overlapping rows and columns after panning at 125% zoom, a grid on a transparent frame rotated 25° and a child snapping from x = 153 to 155. Resizing Deck from 540 to 600 px widened each of three columns from 150 to 170 px. The PNG and HTML downloads matched the original bytes after adding guides.

The [file tests](../packages/core/src/layout-guides.test.ts) cover legacy documents, multiple pages, copies, clipboard data and malformed guides. Frame settings survive reload. Shift+G changes visibility for the view without adding a history entry. [Paper documents the shortcut](https://paper.design/docs/support). Guide types, stretch behavior, the 64-track limit, defaults and snapping are Draftroom choices pending direct comparison.

## Wrapped flex lines

On 3c0ae34 all five [Swatches](../apps/editor/e2e/flex-lines.spec.ts) started at y = 20. The importer lost both gaps when CSS supplied two values. At 300 px wide, the row layout now starts lines at y = 20, 100 and 180. The column layout starts columns at x = 20 and 152. The browser test compares each child's bounds in native CSS, the editor, exported HTML and a fresh import. I inspected both layouts, centered lines, a move onto the last row and a copy into the second column.

[Drop tests](../apps/editor/src/flow-insertion.test.ts) cover unequal heights, gaps, excluded siblings and boundaries. The gesture uses line positions measured before the preview so moving the pointer can undo a proposed reorder. [MCP](../apps/editor/e2e/mcp.spec.ts) reports computed wrap, line alignment and both gaps.

The inventory now tracks flex wrapping and CSS Grid separately. [Paper’s build log](https://paper.design/build-log) documents wrapping. The [roadmap](https://paper.design/roadmap) lists CSS Grid as planned. All original layout criteria remain in the completion check. Compare controls, defaults and drag behavior directly. Reverse wrapping remains unsupported.

The [offline export test](../apps/editor/e2e/html.spec.ts) originally looked only for individual font requests. It now checks the production font bundle too and confirms Chromium actually loaded a regular face from the downloaded file while offline. All 63 targeted production checks passed.

## Export dimensions and AVIF

On dea522c, [Print](../apps/editor/e2e/export-size.spec.ts) had scale presets alone. Asking Chromium’s canvas for AVIF returned a PNG. A local worker now loads the [jSquash AVIF encoder](https://github.com/jamsinclair/jSquash/tree/main/packages/avif) on demand. I inspected the export controls, PNG copy menu and offline image. Chromium decoded the downloaded AVIF at 253 × 127 with transparent corners and a translucent center. Blocking the encoder load reported a failure and left PNG export usable.

Widths and heights follow the measured, rotated layer. A 90° child filling 260 × 160 px exported at 80 × 130 px and became 80 × 49 px at 0°. The PNG shortcut and menu use the same target. Changing export size leaves the document and undo history alone. [Paper’s build log](https://paper.design/build-log) lists AVIF and size presets. The linked dimensions, rounding and encoding settings are Draftroom choices pending comparison.

## Independent corners

On c967260, importing the [Sticker fixture](../apps/editor/e2e/corners.spec.ts) flattened 72, 12, 54 and 0 px to four square corners. The same fixture now clips its child at the top left and keeps the bottom left clickable at 100% and 125% zoom. I inspected both inspector widths and the downloaded PNG. Eight pixels in from each corner, the PNG was transparent, opaque, transparent and opaque in clockwise order. Opening the exported HTML restored editable radii.

[Paper’s build log](https://paper.design/build-log) describes independent controls. Linking from the top left and the 9999 px pill preset are Draftroom choices pending comparison. HTML import reports omitted percentage or elliptical corners except for supported 50% ellipses. MCP accepts individual pixel properties or shorthand and rejects mixed declarations. Existing numeric document radii remain valid.

## Gradient fills

On 05eafeb, importing [Dawn](../apps/editor/e2e/gradients.spec.ts) dropped a three-stop gradient. The inspector now shows its 125° direction and the middle stop at 42% with 70% opacity. I inspected the linear, conic and text results. An early renderer used a background shorthand that cleared the canvas image while exported HTML retained it. Separate CSS color and image properties fixed the discrepancy. Chromium decoded the PNG with alpha 0 at the clipped corner, 255 on the left and 128 on the right. The offline HTML matched the canvas.

The [core tests](../packages/core/src/gradients.test.ts) cover file and style transfer, equal positions for hard stops and invalid paint data. The inspector inserts an interpolated stop halfway across the widest interval. Returning to Solid uses the first color. These are Draftroom defaults. [Paper’s build log](https://paper.design/build-log) describes gradient text, angles and direct manipulation. Handle interactions need a separate check.

## On-canvas gradients

On 04a4c1d, the [Beacon fixture](../apps/editor/e2e/gradient-handles.spec.ts) showed no controls on the artwork. Pressing G now projects the three stops onto the selected layer. I inspected the linear, radial and conic tracks and the snap indicator on a 90° parent at 125%. The editor uses the measured padding box and transforms the pointer back into local coordinates. Two stops at the same position originally overlapped. Their handles now separate so either can move independently.

The browser tests compare PNG bytes with editing on and off, check that drag previews leave storage untouched, cancel with Escape or window blur and undo a completed drag in one step. Shift-click with the eyedropper adds a color midway across the largest interval. Five screen pixels of snap tolerance, 45° angle targets, 15° Shift steps, Ctrl or Command bypass and the G shortcut are Draftroom choices pending comparison. [Paper’s build log](https://paper.design/build-log) describes direct handles, snapping and sampling.

Radial fills use a single ray to the farthest corner for both circle and ellipse. Conic stops near the shared 0% and 100% endpoint clamp small overshoots within five percentage points. A drag uses its starting angle and current pointer position. It does not count turns. For very small rings the five-pixel tolerance can cover a large angle. Use the inspector for exact positions.

## Stacked box shadows

On d157cc5, importing the [Clay fixture](../apps/editor/e2e/shadows.spec.ts) produced a flat tile with a computed shadow of `none`. The tile now has a warm inner highlight and a soft brown shadow. The inspector edits each entry separately and uses the same paint order as CSS. I inspected the two-shadow stack at 1440 pixels and a three-shadow stack with one hidden entry at 900 pixels.

The browser tests reopen a hidden shadow, paste styles onto text and inspect the downloaded HTML offline. They decode the PNG and sample the inset, falloff and both sides of a clipping edge. [MCP tests](../apps/editor/e2e/mcp.spec.ts) check that the computed styles include the artwork’s shadow and omit the editor’s artboard decoration. [Core tests](../packages/core/src/shadows.test.ts) cover saved files, older layers, invalid data and clipboard transfers.

Shadows apply to the text box. HTML import accepts pixel lengths and sRGB paints. An unsupported entry skips the stack with a notice. Raster downloads retain the selected bounds and crop effects outside them. Compare these choices, including the default black shadow at 20% opacity, with a permitted reference.

## Layer effects and paint opacity

On b3176fb, [Prism](../apps/editor/e2e/compositing.spec.ts) lost both filters and Multiply during HTML import. The upper panel turned opaque white. Solid fills and strokes now preserve alpha separately from layer opacity. Gradient fills multiply each stop’s opacity by the fill percentage. Swapping solid paints carries each color’s alpha. Selection handles render outside blurred and blended ancestors.

I inspected the panel at 1440 and 900 pixels. The test renders the same original HTML in Chromium and Draftroom, once with a shadowed rectangle and once with a child stripe and 70% parent opacity. It compares all channels of the 480 × 320 canvas, standalone HTML and decoded PNG against the browser rendering. The flat fixture’s canvas and HTML screenshots matched byte for byte. The PNG differed by at most two channel levels. The [eyedropper test](../apps/editor/e2e/eyedropper.spec.ts) captures the entire viewport before sampling a blurred edge. A one-pixel screenshot had cropped away the backdrop.

The inspector offers 17 blend options including Normal. Pixel comparisons cover Multiply. Screen is checked on reload. HTML folds gradient alpha into each stop and isolated exports have no sibling backdrop. Unsupported filter chains and non-pixel blur units trigger an omission notice. These are browser checks. Paper comparisons remain pending.

## Live layer CSS

At `e7a7b9a`, selecting Verse in the Folio fixture offered no Copy CSS action. The inspector now previews one rule from the current canvas scene. A drag changes the displayed offsets before release and Escape restores them. The inspector, canvas menu and CSS download use the same serializer. Inspection works on protected layers without enabling edits. The [browser tests](../apps/editor/e2e/layer-css.spec.ts) also cover clipboard denial and undo.

The first paste placed the frame at its canvas coordinates of −210, −120. Top-level rules now start in normal flow and establish a containing block for children. I checked the inspector at 1440 and 900 pixels. I pasted the three copied rules into an offline Chromium page with matching markup and the system font. At the same viewport position, three shadow pixels differed by one level per RGB channel across the 420 × 240 frame. The shared comparison checks every channel with a tolerance of two. Widening the frame from 420 to 520 pixels grew the Fill text from 272 to 372 pixels. The [unit tests](../apps/editor/src/layer-css.test.ts) cover selector escaping, clipping, limits, gradients, borders, effects and pins.

This exports one class per layer. Matching names can produce the same selector. Fonts and markup come from the consuming project. Token references and direct comparison remain open.

## Solid color tokens

At `190cd6a` the Fill panel offered no action to save the teal sail in the original Cove design as a shared color. Create a token from one solid fill or text color, bind it on another page and use the pencil to edit it. Save commits one history entry across the file, including hidden and locked uses. A direct paint override detaches the edited layer. A duplicate keeps its link. A pasted layer keeps a link only if the destination has the same token ID and color. Otherwise it keeps its resolved paint.

The [Cove browser tests](../apps/editor/e2e/color-tokens.spec.ts) exercise editing, cancellation, undo, redo, reopening JSON, reload, detachment, deletion, clipboard transfer and invalid file recovery. I inspected the controls at 1440 and 900 pixels. The duplicate-name message initially appeared below the narrow viewport. The test now checks that the entire alert is visible and the name input has focus. The [MCP test](../apps/editor/e2e/mcp.spec.ts) verifies undo restores a binding after a raw color override. [Core tests](../packages/core/src/color-tokens.test.ts) cover legacy files, validation, protected layers and cross-page propagation.

Copied CSS uses a stable custom property with the resolved fallback. In a fresh offline document the default sail rendered in teal. Defining the property in red changed both the sail and the label while preserving the label’s 40% fill opacity. Only solid fill and text color are bindable. This check uses Chromium. Direct comparisons remain pending.

## Typography tokens

At `bf80c26`, selecting the masthead on the Quay fixture showed only local typography controls. Text layers now support named type styles. The pencil edits a draft. Save applies one revision to every use across pages. Local edits detach the affected style independently of the color token. Changing words keeps both links. Detaching or deleting a style leaves the last resolved typography in place.

The [Quay browser tests](../apps/editor/e2e/typography-tokens.spec.ts) bind a 46 px serif heading to a label on another page. One save changes both to 27 px italic monospace with custom tracking, line height, alignment and weight. Undo, redo, reload and reopening a downloaded document preserve the expected state. An offline stylesheet check renders the original size, family, weight and tracking, then overrides size, family and weight via CSS variables. [Core tests](../packages/core/src/typography-tokens.test.ts) cover protected uses, validation, legacy files, copy reconciliation and invalid definitions.

I inspected the controls at 1440 and 900 pixels. The first narrow screenshot clipped the selected name to three letters. Stacking the label above the value fits “Harbour title” at that width. External fonts remain the consumer’s responsibility. Direct comparisons remain open.

## Numeric variables

At `8e964f7`, the Slip fixture showed local gap, padding and radius fields without a shared value control. **Variables** now saves the selected property's pixel value. The same number can drive several properties per layer. Each reference retains a resolved value for detachment, copy and deletion. Changing the number resizes pinned descendants through the same path as a manual resize. A linked child dimension takes priority over a stretch pin. A zero edit fails if any width or height uses the number.

The [Slip browser tests](../apps/editor/e2e/number-variables.spec.ts) link a frame’s gap, padding and radius to a stamp’s width and height on another page. Changing 18 to 32 moves the second child to x = 164, including the 32 px inset, 100 px stamp and 32 px gap. A single undo restores both pages. Redo, reload and reopening the downloaded file keep all five links. After reopening, detaching Gap used to select Padding automatically. The inspector now keeps Gap selected and shows that its link is gone. I inspected the variable selector at 900 pixels and the edit form at 1440 pixels.

A separate offline page checks fallback values and a CSS override. Tests also cover wrapped row and column gaps, independent corners in clockwise order, fractional values and pin constraints. [Core tests](../packages/core/src/number-variables.test.ts) cover protected and inactive layers, legacy files and invalid references. Grid gaps remain open with CSS Grid. Direct comparison remains pending.

## Document and frame themes

At `bab0009` the Beacon fixture could link colors and numbers but offered no theme controls. Modes now apply to the document or an individual frame. Descendants inherit the nearest mode unless a frame chooses Base or another mode. A mode can override a token’s color, numeric value or whole text style. Selecting Base edits the shared default. Reset removes one override. Deleting a mode clears its references and restores inheritance. Each command records one revision.

The [Beacon browser tests](../apps/editor/e2e/theme-modes.spec.ts) show Day and Night frames side by side with 16 and 32 px gaps and 30 and 24 px nested headings. I inspected both frames at 1440 pixels and the renamed mode in the 900 pixel inspector. Undo, redo, reload and opening a downloaded document keep the expected links. The tests also create a document mode with no selection, switch nested frames, reject duplicate names and undo a confirmed deletion. [Core tests](../packages/core/src/themes.test.ts) exercise reparenting, protected layers, malformed documents and independent overrides.

The theme download provides complete CSS scopes so a nested frame can clear an inherited line clamp as well as change colors and dimensions. A fresh offline Chromium page loads the downloaded file with two inspected rules, then switches modes using the exported attributes. [CSS tests](../apps/editor/src/theme-css.test.ts) check the individual custom properties. Direct comparison remains pending.

## Token libraries and aliases

The [Tern browser tests](../apps/editor/e2e/token-file.spec.ts) download a library with a grouped color, a linked surface, a gap and a type style. Importing that file into an empty document restores the Lagoon mode. Undo removes the import in one step, redo restores it and reload preserves the links. I inspected the alias editor at 1440 pixels and the import and download controls at 900 pixels. A separate Chromium page renders the downloaded CSS in Lagoon and Base.

The [library tests](../packages/core/src/token-file.test.ts) check a subset of the [Design Tokens Format](https://www.designtokens.org/TR/2025.10/format/), including inherited types, forward references, group roots, name collisions and unsupported units. Mode overrides, original IDs, exact names and additional type settings use a Draftroom extension. Aliases follow source edits across pages. Unlinking or deleting a source keeps resolved values. Cycles, inconsistent saved values and zero widths through aliases fail validation. Comparison remains pending.

## Independent border sides and placement

At `8997d93` the Shoal HTML fixture lost all four borders on import. Its 340 × 168 frame now has a 10 px solid top, 4 px dashed right, 6 px double bottom and 8 px dotted left. I inspected the edited right edge at 1440 pixels and the outside placement at 900 pixels. The first narrow view put the title against the top stroke. It now clears the visible paint.

The [browser tests](../apps/editor/e2e/borders.spec.ts) check an individual edit, applying one side to all four, undo, visibility, reload and one-sided borders. The content measures 328 × 152 inside, 334 × 160 centered and 340 × 168 outside. The outside PNG measures 352 × 184 and includes the top and bottom colors. Downloaded CSS paints the left side on a fresh page. Re-imported HTML keeps two editable layers and the correct outside stroke.

[Geometry tests](../apps/editor/src/borders.test.ts) cover fitting, alignment and rotated bounds. [Paint tests](../packages/core/src/paints.test.ts) check side sampling, file round trips and invalid values. Center reserves whole pixels inside. CSS alone needs visible overflow for an outer stroke. HTML and React exports keep the content in a separate container. Comparison remains pending.

## Raster image fills

Kite is an original 240 × 144 two-color raster with a cream circle. The [browser tests](../apps/editor/e2e/images.spec.ts) drop PNG, paste JPEG and choose WebP. They check cancellation, a corrupt batch, a delayed decode after changing documents, replacing a solid fill and undo. A 60 px trim from the left leaves the circle at x = 60 in a 180 × 144 export. PNG samples match after reload and reopening both a downloaded document and exported HTML. Contain leaves transparent space above the image. Fill stretches to the edge.

[Geometry tests](../apps/editor/src/image-fill.test.ts) check repeated crops, expansion and ordinary resizing. [Document tests](../packages/core/src/images.test.ts) cover style and layer transfers and reject malformed or external sources. The editor decodes every file before committing a batch. The shared paint renderer keeps crop and fill opacity separate from borders and children. Embedded bytes make downloads self-contained but can exceed the browser autosave quota. Use Download a copy if saving fails. Direct comparison remains pending.

## Stacked fills

The [Tidepool tests](../apps/editor/e2e/fill-stack.spec.ts) add a translucent orange fill above a blue tile, compare a zoomed canvas sample with a downloaded PNG and move the orange below the blue. The center returns to blue. Hiding blue reveals the half-transparent orange. The corner stays clear and the border stays opaque. Undo, reload and HTML import reproduce the painted result. Other checks exercise gradient handles, token CSS, a hidden image and three fills clipped to editable text.

The original fill anchors the stack so moving it preserves its color token. Only that fill supported a token at first. See [color tokens on every color](#color-tokens-on-every-color). [File and clipboard tests](../packages/core/src/fill-stack.test.ts) cover older single fills, copied styles, hidden rows, bad data and protected groups. HTML exports omit hidden paints and store visible raster bytes once in CSS. Direct comparison remains pending.

## CSS Grid

The [Harbor tests](../apps/editor/e2e/grid.spec.ts) compare four original tiles against a separate Chromium grid. At 420 × 220 with 12 px padding and gaps of 8 px vertically and 12 px horizontally, Jetty spans two columns at 200 × 80 and Beacon spans two rows at 184 × 196. Changing the width to 516, editing tracks and placing Beacon on lines 1 through −1 keeps the bounds equal through reload and HTML export. A responsive variant checks automatic placement and implicit rows at widths of 420 and 284. Automatic columns now stretch to 124 px each instead of collapsing to 1 px.

The same tests cover dense flow, undo, freezing positions, restoring a pinned tile and binding both gaps to a variable. The saved file restores 24 px gaps and a CSS override changes both to 32 px. [Core tests](../packages/core/src/grid.test.ts) check old documents, saved grids, clipboard validation and variable updates. Named lines, named areas and CSS expressions in track sizes remain unsupported. Paper availability and direct comparison remain unconfirmed.

## Pen paths

The [Skiff browser tests](../apps/editor/e2e/pen.spec.ts) draw a four-point hull. The unfilled interior passes clicks through at 100%, 125% and 156.25% while the stroke selects the path. The closed hull measures 236 × 56. A 6 px centered stroke produces a 242 × 62 SVG and PNG with the expected stroke and fill colors and a transparent corner. The tests check HTML, a copied React curve, SVG in Chromium and reopening the saved document. SVG downloads currently cover individual paths. Gradients and stacked paints use clipped HTML inside SVG, which limits portability.

Editing keeps a preview separate from the saved path. In a 90° frame, moving an anchor after resizing leaves the other end in place. Escape cancels the motion. Undo reverses the move and resize separately. [Geometry tests](../apps/editor/src/path-geometry.test.ts) check extrema, bending and splitting cubic curves, including the closing segment. [File tests](../packages/core/src/path.test.ts) cover the original viewport and relative control handles, reject malformed clipboard and file data and keep older layer kinds independent of the new path field. Direct comparison remains pending.

## Editable SVG import

Paste markup, drop an SVG or choose a file in Open. Draftroom reads the XML in a detached document and converts groups and shapes into editable layers. All contours of a compound path share a coordinate system and fill rule. The [path parser tests](../apps/editor/src/svg-contours.test.ts) cover shorthand and relative commands, quadratic curves, arcs, closing handles and malformed subpaths. The [document tests](../packages/core/src/path.test.ts) check the saved contour and stroke settings.

The [Pennant browser tests](../apps/editor/e2e/svg-import.spec.ts) compare a 240 × 160 drawing with native SVG in Chromium. Five samples on each path match to a tenth of a pixel. A second drawing checks fill coverage on an 80 × 40 grid after unequal viewBox scaling, translation and rotation. At 125% zoom the dropped group measures 250 × 150 and centers on the pointer. I inspected the rotated shapes, the editable curve and the transparent cutout after moving an inner corner. The cutout survives reload and reopening the downloaded path. The tests also cover clipboard alternatives, mixed bitmap and SVG insertion, undo and recovery from rejected files.

The importer uses svg-pathdata 8.0.0. Arcs use cubic approximations. Unequal scaling uses a single stroke width based on the geometric mean of the scales. SVG paint servers, text, filters, masks and embedded documents remain unsupported. These checks use original fixtures and Chromium. Direct comparison remains pending.

## SVG artboards and groups

Choose SVG in Export for a shape, group or frame. Draftroom writes the measured layers in document order, omits hidden branches, and uses SVG paths, group transforms, local gradient definitions and rectangular clips. The importer now reads supported local paint and clip references and rejects missing references before insertion.

The [Reef browser tests](../apps/editor/e2e/svg-export.spec.ts) export a 280 × 180 artboard with a rotated gradient rectangle at 85% opacity and an ellipse with a centered stroke. I inspected the original, the standalone SVG in Chromium and the reopened drawing. The viewBox and dimensions match, and five sampled colors agree within two levels per channel. Tests check clipped group contents, off-center radial gradients, outside stroke bounds and Chromium hit testing at ten points on a box with unequal oversized radii. The [outline tests](../apps/editor/src/svg-shape.test.ts) cover corner scaling and insets, ellipse geometry and reopening paths. The [pen test](../apps/editor/e2e/pen.spec.ts) checks that the downloaded gradient curve uses native SVG stops.

Reopening preserves the sampled appearance but may split fill and stroke into separate paths. Arbitrary clips, transformed gradient coordinates and uneven scaling remain limited. A selection with text, images, stacked paints, conic gradients or unsupported effects uses a self-contained HTML branch in `foreignObject`. The conic fixture checks every pixel against the canvas in Chromium. This output needs browser support and cannot be imported as editable vectors. Direct comparison remains pending.

## Raster artwork at three scales

The [Jetty tests](../apps/editor/e2e/raster-artwork.spec.ts) cover all nine combinations of PNG, JPEG and WebP at 1×, 2× and 3×. A 320 × 160 artboard contains an original bitmap, a shadow, a linear gradient and bold Inter lettering. Each test takes a live screenshot at the requested device pixel ratio, decodes the downloaded file and compares pixels at the same physical resolution. The existing exporter passed without changes.

The checks require the exact scaled dimensions, transparent PNG and WebP corners and a near-white JPEG corner. They compare six color samples, including points inside and outside the shadow, and require over 98% intersection over union of the white letter masks. In the production preview the lowest overlap was 98.5% for WebP at 1×. I inspected the 1× PNG, 2× JPEG and 3× WebP. This covers the example in Chromium. Direct comparison remains pending.

## Design tokens in MCP reads

Read-only clients can list file definitions and mode overrides with `get_tokens`. Both `get_basic_info` and `get_node_info` report the document mode and available modes. Full node inspection also reports the inherited mode and each bound property’s token ID, immediate alias target and resolved value. Literal properties have no binding.

In the [Pine browser test](../apps/editor/e2e/mcp.spec.ts), switching a frame from Night to Base changed its radius from 22 to 6 px and its heading from 34 to 26 px. The text color changed from `#cceedd` to `#214433`. I inspected both screenshots. The IDs stayed stable, the second page kept its explicit Base setting and undo restored the original values. Reads preserved the saved file and selection. The [binding tests](../apps/editor/src/mcp-bindings.test.ts) cover nested overrides, aliases and every numeric binding. Direct comparison of the MCP contract remains pending.

## Design token edits through MCP

The [Grove browser tests](../apps/editor/e2e/mcp.spec.ts) create color, spacing and typography tokens in an empty file. They check assigned IDs after reload, rename and recolor a token, remove the spacing token and undo the batch in one step. A read-only connection rejects both tools. Duplicate names, repeated targets, invalid arguments and a change reaching a locked branch on the inactive page leave the file unchanged. [Core tests](../packages/core/src/define-tokens.test.ts) cover unbound definitions and token file round trips.

I inspected the permissions dialog and both states of the Pine fixture. A Night override changed the heading to gold at 40 px and the radius to 36 px. A Base edit propagated through the alias on the other page. Deleting the bindings kept the two distinct colors. Undo restored the mint heading at 34 px and the 22 px radius. The request formats are Draftroom’s own. Direct comparison remains pending.

## Combined PDF export through MCP

The [Atlas tests](../apps/editor/e2e/mcp-pdf.spec.ts) use a read-only client to request Sage, Elm, Berry and Sky from two rows with the right column first in each row. Draftroom’s default canvas order returns Elm, Sage, Sky and Berry. I rendered the PDF with Poppler and inspected all four pages against the canvas. `pdfinfo` reported 180 × 108, 195 × 117, 210 × 126 and 225 × 135 points. The 2× rasters retained the same physical sizes as the 1× export. I also inspected all five pages in explicit request order with Cove from the inactive page first.

Tests decode PDF image streams, check both colors and dimensions, export the current selection and check that hidden, missing, repeated, oversized and nested targets cannot produce a partial document. A failed worker load leaves the next export usable. With a cold dependency cache, the first export disconnected MCP until Vite prebundled the writer. The cold-start run now passes. This version rasterized artwork and text. Pages are vector now, as described under crisp vector rendering. The page ordering rule and CSS pixel conversion are Draftroom choices pending direct comparison.

## Artboard activity during MCP edits

The [Beacon tests](../apps/editor/e2e/mcp-activity.spec.ts) connect a local MCP client, edit Amber and a child of Moss together, then finish Amber through a descendant. I inspected both badges and the remaining Moss badge in Chromium. At low zoom the badge became wider than the artboard, so narrow titles now use a dot. Finishing leaves saved JSON, selection and exported JSX unchanged. One undo reverses the batch. A draft title survives a finish request.

Activity follows edits on inactive pages and clears on disconnect or file change. [Unit tests](../apps/editor/src/mcp-activity.test.ts) cover reparenting, layer order, deleted boards, token updates and unchanged layers cloned by validation. Draftroom marks a board after a successful content change and keeps it marked until the client finishes or the connection ends. The timing and badge design await direct comparison.

## Portable text in pixel comparisons

The Day pass and Jetty tests failed on GitHub’s Linux runner at 1×. I reproduced all four failures by selecting RGB subpixel text in Fontconfig. With the same browser and files, disabling LCD text made Day pass match byte for byte and all three Jetty formats pass the existing glyph overlap check. Playwright now uses grayscale text for comparisons with portable image data. Production rendering retains the user’s display settings.

## Font lookup through MCP

The [Specimen tests](../apps/editor/e2e/mcp-fonts.spec.ts) query Inter through a read-only connection. Chromium reports normal and italic faces with weights 100 to 900. The browser lists a face per Unicode subset. Draftroom combines duplicate entries and distinguishes generic CSS families from missing names. Selection, saved JSON and undo history stay unchanged.

I inspected the connected panel with local lookup enabled and tested a real installed face. A client cannot trigger the browser prompt. Chromium returned an empty list on denial, so Draftroom reports local fonts unchecked and lets the user retry. Disabling lookup and reconnecting both remove access. Local weights are estimates from style names. Adding a local family to the font picker remains separate work.

## Static JSX through MCP

The [Parcel tests](../apps/editor/e2e/mcp-jsx.spec.ts) insert a ticket as static JSX, then replace its middle row. I inspected the dark Pier & Bay row and the red North Pier replacement. The header and footer kept their sibling IDs and the footer stayed at y = 166. The 360 × 220 screenshot matched byte for byte after exporting inline JSX, replacing the ticket with that JSX, and again after undo, redo and reload.

The development server parses one element or fragment with Oxc and sends supported HTML to the existing editor transaction. The tests reject an expression after a valid child without changing selection, content or undo history. [Style tests](../apps/editor/server/jsx-style.test.ts) check literal values and rejection of dynamic or conflicting properties. JSX uses the HTML importer’s layout and styling limits. Class-based styles and component modules remain distinct work. Direct comparison is pending.

## Personal files and artboard covers

The [Harbor browser tests](../apps/editor/e2e/dashboard.spec.ts) start with a single legacy document. I inspected the cross-folder results in Chromium. Harbor Book in Port still showed the teal Bay artboard. Harbor Print in Port / Posters showed the orange Pier after deleting Bay from the copy. Both reopened independently. Choosing Pier as the original’s cover in a separate run survived a switch and a reload without changing the design JSON. The [page tests](../apps/editor/e2e/pages.spec.ts) cover icons and dividers.

The active file keeps its original autosave slot. Switching files stages both designs in the directory until the active write succeeds. Tests exercised failed writes, reload on both sides of that write, undo and redo across New, a stale tab and corrupt directory data. [Folder tests](../apps/editor/src/file-folders.test.ts) check parent links, cycles, paths and duplicate names. Files share local storage quota. Switching requires temporary space for both designs. A stale write check does not coordinate simultaneous edits.

## Personal file management through MCP

The [Wharf tests](../apps/editor/e2e/mcp-files.spec.ts) connect the MCP SDK to an original design in Chromium. I inspected the opt-in and connected panels. The files token exposed only the library tools. Both canvas modes rejected library calls, and file mode rejected layer access. I checked that the archived Harbor folder appeared once and that restoring Dispatch after a reload showed both Chart and Freight. Renaming and moving Dispatch kept its contents and IDs. Restoring Harbor left an individually archived design hidden until restored separately.

The [folder tests](../apps/editor/src/file-folders.test.ts) cover old records without an archive flag, deep nesting, cycles, duplicate names and invalid moves. Archive and restore keep the file data in local storage. The current file and its ancestors stay available. The tests also check that a failed save publishes no metadata changes and that undo cannot reopen an archived design. A file token applies to the library in this browser until disconnected. It has no access to layers.

## Web fonts and variable weights

Draftroom now ships variable normal and italic faces for Inter (100–900), Source Serif 4 (200–900) and JetBrains Mono (100–800) alongside the CSS generic families. The typography inspector exposes a bounded variable weight input for web fonts and clamps weight edits to the active face's axis without adding a no-op history step at the boundary. Switching families in the picker clamps out-of-range weights, while imported documents retain their saved weights until edited.

The [Orchard browser tests](../apps/editor/e2e/typography.spec.ts) hold back the italic Source Serif 4 woff2 response to measure fallback layout, release it and verify that both the auto-sized title and its hug parent reflow cleanly. I inspected the typography controls at 1440 and 900 pixels and stacked the Font family label above its selector so longer family names stay readable in the narrow inspector. An offline HTML export of Source Serif 4 italic (635) and JetBrains Mono normal (550) loads both faces with JavaScript disabled, omits unused Inter bundles, matches the canvas interior pixels byte for byte and reimports as editable layers. [Web font tests](../apps/editor/src/web-fonts.test.ts) verify layer CSS font stacks and single-quoted Tailwind 4 utilities through the Oxide scanner, and [MCP font tests](../apps/editor/e2e/mcp-fonts.spec.ts) verify lookup of all three bundled families. Arbitrary remote font catalogs and direct comparison remain pending.

## MCP client setup and connection status

The Local MCP panel now provides ready-to-use setup templates for Claude Code, Cursor, Codex, VS Code and Custom HTTP. Rendered previews always display `<token>` so session credentials stay out of the DOM and browser storage. Once connected, **Copy setup** copies the selected client's complete CLI, JSON or TOML configuration with the active bearer token directly to the clipboard.

The [MCP setup tests](../apps/editor/e2e/mcp-setup.spec.ts) enable a read-only session, copy Cursor's JSON config, parse its endpoint and header, connect a real MCP SDK client (`cursor-agent 1.2.0`), verify that the panel transitions from waiting to `Connected to cursor-agent 1.2.0`, verify zero credential presence in DOM markup or local storage, switch presets, disconnect and confirm HTTP 401 revocation. I inspected both the waiting and connected panels in Chromium. [Client setup tests](../apps/editor/src/mcp-clients.test.ts) verify JSON, TOML and POSIX shell quoting. Direct comparison remains pending.

## sRGB and Display P3 color gamut

Draftroom now accepts both hex sRGB (`#rrggbb`) and Display P3 (`color(display-p3 r g b)`) colors across fills, strokes, text strokes, gradients, shadows and color tokens while keeping opacity separate. Conversions pass through linear light only when switching spaces, and out-of-sRGB-gamut P3 coordinates are preserved without clipping until explicitly converted to sRGB.

The shared [color picker](../apps/editor/src/color-picker.tsx) detects the active color space automatically, shows an out-of-gamut warning when a P3 paint exceeds sRGB and commits each edit in one undo step. The [gamut browser tests](../apps/editor/e2e/color-gamut.spec.ts) verify automatic space detection, P3 channel editing, HTML import, Layer CSS, offline HTML, SVG, Tailwind and color-managed PNG exports alongside reload and undo. [Core color tests](../packages/core/src/color.test.ts) cover linear-light conversion, gamut boundaries and malformed P3 rejection. Multi-display hardware checks and direct Paper comparison remain pending.

## Browser WebMCP tools

Draftroom now exposes read-only and optional file-scoped edit tools to eligible browser agents through `navigator.modelContext` behind explicit consent in the MCP panel. The [WebMCP adapter](../apps/editor/src/webmcp.ts) supports both browser registry API shapes, reuses Draftroom's read and edit handlers with activity badges and undo, and immediately unregisters tools and rejects stale handles when disabling or switching files. [Unit tests](../apps/editor/src/webmcp.test.ts) and [browser tests](../apps/editor/e2e/webmcp.spec.ts) verify discovery, execution, undo and document-switch cleanup. Browser sessions exclude personal file management, installed local fonts and server-dependent JSX parsing.

## Figma JSON and clipboard import

Opening a Figma JSON export or pasting marked JSON/SVG Figma clipboard payloads now creates editable native Draftroom layers in one undoable step. The [Figma importer](../apps/editor/src/import-figma.ts) preserves hierarchy, auto-layout, per-edge padding, corner radii, fills, strokes, typography and vector geometry while reporting unsupported constructs in an omission summary and rejecting malformed payloads without changing the document. Pen editing also uses measured vector positions inside auto-layout frames. [Unit tests](../apps/editor/src/import-figma.test.ts) and [browser tests](../apps/editor/e2e/figma-import.spec.ts) cover both JSON file open and clipboard paste. The importer also reads Figma's binary clipboard format, including paste on top and paste to replace. Components arrive as detached layers. Missing images can be fetched with a Figma token, which is not saved. The binary tests use generated payloads. A copy from the real Figma app is still untested, and live component links remain unsupported.

## Responsive breakpoint artboards

Top-level artboards now support named responsive breakpoints (including Mobile 375, Tablet 768 and Desktop 1280 presets plus custom widths), canvas breakpoint badges, and a live side-by-side responsive preview strip. Switching the active breakpoint resizes the artboard and reflows flex, grid and pinned descendants in one undoable step. Standalone HTML and Layer CSS exports emit descending `@media (max-width: ...)` rules and pinned child overrides. [Core breakpoint tests](../packages/core/src/breakpoints.test.ts) and [browser tests](../apps/editor/e2e/breakpoints.spec.ts) verify reflow, side-by-side preview, persistence, undo and exported media queries.

## Reusable components, overrides, variants and detach

Frames can now be promoted to reusable main components, instantiated across pages, nested inside other components, customized with selective slot overrides and variant/text/boolean properties, exported as typed React TSX props, and detached into standalone editable layers. Edits to a main component propagate across linked instances while preserving non-conflicting overrides, and deleting a main component detaches existing instances gracefully while remaining undoable. [Core component tests](../packages/core/src/components.test.ts) and [browser tests](../apps/editor/e2e/components.spec.ts) cover all four component workflows, reload persistence and compiled TSX output.

## Procedural shader and texture fills

The first version supported Mesh, Grain and Halftone fills, since replaced by the full shader library below. They are stored as a discriminated `Fill` variant alongside solid, gradient and image fills. The deterministic 2D renderer respects corner radius, clipping, fill opacity and pause state, while inspector controls commit parameter edits in one undoable step. PNG, JPEG, WebP, SVG, offline HTML, Layer CSS and React/Tailwind exports embed deterministic static fallback frames plus `draftroom-shader` configuration metadata that round-trips on HTML import. [Core shader tests](../packages/core/src/shaders.test.ts), [renderer tests](../apps/editor/src/shader-render.test.ts) and [browser tests](../apps/editor/e2e/shaders.spec.ts) verify validation, live rendering and exports.

## Crisp vector rendering and HiDPI large-document performance

Vector paths now support `vectorEffect: "non-scaling-stroke"`, line cap, line join and fill-rule controls in the inspector, SVG import and JSX export, while resizing vector group containers scales unpinned children proportionally without breaking pinned constraints. Canvas rendering now memoizes unchanged layer branches, culls offscreen root artboards (with offscreen fallback for inactive/culled measurements), coalesces wheel and pointermove bursts on `requestAnimationFrame` and aligns pixel-grid hairlines to `devicePixelRatio`. [Vector unit tests](../apps/editor/src/vector-rendering.test.ts) and [browser tests](../apps/editor/e2e/vector-hi-dpi.spec.ts) verify 800% vector sharpness, non-scaling strokes and 250-layer interaction at DPR 2.

## Native desktop shell, local files, fonts and offline MCP bridge

`apps/desktop` is an Electron app started with `pnpm desktop`. It has tabs, several windows, native menus and native file dialogs. Quitting, closing and reloading never drop unsaved work without asking, and recovery copies survive a crash. It keeps one local address, so saved MCP connections and preferences survive a restart. Local fonts, Google Fonts, pasted web images and the MCP bridge work inside it. [Desktop tests](../apps/editor/e2e/desktop.spec.ts) run the real app on Linux. The macOS app and DMG are configured but have never been built or run.

PDF export prints vector pages with selectable text. See the [PDF tests](../apps/editor/e2e/mcp-pdf.spec.ts).

## MCP component search, component modules and code links

`find_nodes` now supports multi-page component (`componentId`, `componentName` wildcards, `component` / `variant` / `instance` roles) and token (`tokenId`, `tokenName` across color, typography and number variables) filters alongside existing page, branch, name, text and CSS filters. Draftroom MCP also adds `get_jsx_component`, `write_jsx_component`, `update_props`, `reset_overrides` and `set_component_link` with validated `ComponentLink` persistence on main components, single-step undo, sibling-isolated override updates and linked import codegen in `get_jsx` that reverts to inline markup on unlink without shifting canvas pixels. [MCP component unit tests](../apps/editor/src/mcp-components.test.ts) and [browser tests](../apps/editor/e2e/mcp-components.spec.ts) verify all three workflows.

## Sandboxed web page snapshot capture

Draftroom now imports stylesheet-backed HTML snapshots into editable native layers via the **Import web snapshot** dialog or HTML paste/file-open. The [snapshot importer](../apps/editor/src/import-snapshot.ts) strips scripts, event handlers, iframes and external subresources under a strict CSP, measures computed styles and bounds inside a script-blocked offscreen iframe at desktop (1440), laptop (1280), tablet (768), mobile (390) or custom widths, and commits native frames, flex/grid layouts, typography, paints, borders, shadows, images and SVGs in one undoable step. [Snapshot unit tests](../apps/editor/src/import-snapshot.test.ts) and [browser tests](../apps/editor/e2e/web-snapshot.spec.ts) verify desktop and responsive mobile `@media` capture, editing, reload, undo and script/network blocking.

## Offline SVG, image, animated GIF and MCP artwork generation

The header **Generate** panel (`apps/editor/src/generate-panel.tsx`) and edit-enabled MCP tools now generate deterministic offline raster PNG artwork (including prompt-driven edits to a selected image fill), editable native SVG `Path` layers with live pen anchors, and multi-frame LZW-encoded animated GIF artwork with playback controls, aspect ratio/style/motion selectors, cancellation, error recovery and single-step undo. Read-only MCP sessions reject generation requests cleanly. [Artwork generation unit tests](../apps/editor/src/generate-art.test.ts) (including an independent LZW GIF decoder) and [browser tests](../apps/editor/e2e/generate.spec.ts) verify all four workflows.

## Mixed inline rich text ranges

Text layers now support mixed styled inline ranges (`runs`) for bold, italic, numeric weight, underline, strikethrough, color and validated links through an inline selection toolbar (`apps/editor/src/rich-text.tsx`) with synchronized focus/selection state, visible rich-text caret rendering and keyboard isolation. Editing characters inside or adjacent to styled runs updates run boundaries cleanly and commits in a single undo step, while HTML, React TSX, Tailwind TSX, PNG export, HTML import (filtering unsafe link schemes), clipboard copy/paste and save/reload preserve mixed spans losslessly. [Core rich-text tests](../packages/core/src/rich-text.test.ts) and [browser tests](../apps/editor/e2e/rich-text.spec.ts) verify editing, toolbar transitions, exports and persistence.

## Safari viewing mode and WebKit compatibility

Draftroom now detects Safari user agents (and explicit `?mode=view` / `?viewer=1` URLs) into a dedicated view-only mode (`apps/editor/src/viewer-mode.ts`) with a floating viewer toolbar for page navigation, zoom, fit, inspect CSS and optional opt-in switching to editing, while hiding editing tools and blocking accidental document mutations or storage writes across page switches, pan, zoom and reload. WebKit compatibility additions include `WebkitBackdropFilter` / `-webkit-backdrop-filter` across live canvas styles, CSS export and HTML import, Safari `gesturestart` / `gesturechange` / `gestureend` pinch-zoom handling, and preventing `Backspace` browser history-back navigation in viewer mode and the rich-text toolbar.

Verified on `macOS 27.0.1` (Build `26A434`, `arm64`) against real Apple WebKit (`webkit-2370`, 36/36 WebKit E2E tests passing across `safari-viewer`, `breakpoints`, `color-gamut`, `components`, `pages`, `vector-hi-dpi`, `web-snapshot`, `typography` and `rich-text` toolbar isolation, with visually inspected WebKit screenshots) and macOS Chromium 1248 (505/505 E2E tests and 520/520 unit tests passing after deduplicating macOS FSEvents `Changed` notifications in `apps/desktop/src/documents.ts` and porting E2E keyboard helpers to `ControlOrMeta`). Automated driving of Safari.app `27.0.1` via `safaridriver` requires enabling "Allow remote automation" in Safari Settings.

## Filters, style transfer and pasted images

The inspector has a Filters panel with eight filter types for a layer or its backdrop. Drag a row to change the order. The order is kept in canvas rendering, HTML, CSS, React, Tailwind, PNG, MCP and style transfer. Files with the older blur fields open with matching filters. [Filter tests](../apps/editor/e2e/filters.spec.ts) cover the panel, and [export tests](../apps/editor/e2e/export.spec.ts) compare the pixels of two orders.

Pasted HTML loads `<img>` and inline background images. When a site blocks cross-origin reads, the local server fetches the image. It refuses private and loopback addresses and checks every redirect. A normal paste leaves a sized placeholder and names each image that failed. MCP edits and paste to replace are refused instead. See the [paste tests](../apps/editor/e2e/paste.spec.ts) and [fetcher tests](../apps/editor/server/remote-image.test.ts).

## Multiplayer editing and live presence

Several people can edit one file through the self-hosted server in `apps/server`. Edits merge per property, work offline and survive closing the tab. Undo reverts only your own changes. Cursors, selections, avatars, follow mode and cursor chat are live and never saved. The [collaboration decision](decisions/0002-collaboration.md) explains the design. [Browser tests](../apps/editor/e2e/collaboration.spec.ts), [server tests](../apps/server/src/server.test.ts) and [merge tests](../packages/core/src/collab.test.ts) cover it.

The server still writes a full snapshot on its main thread every 50 edits, which can pause large rooms with many images.

## Google Fonts, font menu and text details

The font menu searches the full Google Fonts catalog offline and loads a font only when it is used or previewed. Favourites, fonts in the file and typography tokens are in the same menu. The Text details panel edits variable axes, OpenType features and the underline. Exports embed the fonts they use and name any that could not be loaded. A preference stops all requests to Google. See the [font tests](../apps/editor/e2e/google-fonts.spec.ts) and [token tests](../apps/editor/e2e/typography-tokens.spec.ts).

## Full shader library

The shader menu (S) places any of 30 shaders and image filters as a layer, each with its own controls and presets. They draw at full resolution, keep their place when paused or edited, and wait for their images before an export. Older shader files migrate on open. MCP can list and set shaders. See the [browser tests](../apps/editor/e2e/shaders.spec.ts) and [model tests](../packages/core/src/shaders.test.ts).

## Canvas and inspector controls

Layers can be flipped, turned by a quarter and given an outline that does not affect layout. The inspector lists every color in a selection and changes all its uses at once. Flex frames have gap and padding handles on the canvas. Pages have their own background color, and one shortcut unlocks every layer. New page and layer fields fail to compile unless multiplayer syncs them. See the tests for [flips](../apps/editor/e2e/flip-rotate.spec.ts), [outlines](../apps/editor/e2e/outline.spec.ts), [selection colors](../apps/editor/e2e/selection-colors.spec.ts), [spacing handles](../apps/editor/e2e/gap-padding-handles.spec.ts) and [page color](../apps/editor/e2e/page-fill.spec.ts).

## Sharing, roles and invitations

The Share dialog uploads the open file to a chosen server after a confirmation. A team has Admins, Editors and Viewers. A document can be limited to the team or opened to anyone with a view-only link. Admins can invite many people at once, review malformed and repeated addresses first, change roles, remove members and revoke links. A change takes effect at once in open editors, and anyone who loses edit access can download edits that had not synced. The [sharing decision](decisions/0003-sharing.md) explains the design. [Browser tests](../apps/editor/e2e/sharing.spec.ts) and [server tests](../apps/server/src/sharing.test.ts) cover it.

Invitations are written to files on the server. Connecting a real mail service is still open. The desktop app asks before it connects to a new server.

## Comments on the canvas

Press C to pin a comment to a point or a layer. Pins follow their layer, and threads hold replies, mentions, images and a resolved state. They sync live in a shared file and are stored with a local one. Sharing a file uploads its comments, and the server records who wrote each one, so an uploaded file cannot forge an author. MCP can list, read and resolve threads. The [comments decision](decisions/0004-comments.md) explains the design. [Browser tests](../apps/editor/e2e/comments.spec.ts), [server tests](../apps/server/src/comments.test.ts) and [model tests](../packages/core/src/comments.test.ts) cover it.

## Wide color, themes, links and other styles

The picker edits OKLCH channels, and pasted OKLCH, LCH, Lab and named colors keep their gamut. A theme can be copied from one file and pasted into another as one undo step. Pages and layers have links. A link to a shared file names its server but carries no access. The inspector lists CSS that it has no control for and can remove it. See the tests for [color](../apps/editor/e2e/oklch-colors.spec.ts), [themes](../apps/editor/e2e/theme-copy.spec.ts), [links](../apps/editor/e2e/layer-links.spec.ts) and [other styles](../apps/editor/e2e/other-styles.spec.ts).

## Command-line MCP relay

An agent can start Draftroom's MCP server as a command, even while the desktop app is closed. Calls reach the open file once the app starts. The user approves each agent in the app, and the app can write the setup for supported agents. The [relay decision](decisions/0005-mcp-relay.md) explains the design. [Browser tests](../apps/editor/e2e/mcp-relay.spec.ts) and [relay tests](../apps/desktop/src/mcp-relay.test.ts) cover it on Linux. Packaged macOS and Windows apps are untested.

## Shared files in the desktop app

Desktop tabs can share, join and accept invitations. The app asks before it connects to a new server and allows only that server in that tab. Comments and their images go with the file when it is shared, saved as a copy or taken out of its room. Shared tabs return after a restart with offline edits. The [desktop rooms decision](decisions/0006-desktop-collaboration.md) explains the design. The [desktop tests](../apps/editor/e2e/desktop.spec.ts) cover it with servers on the same computer.

## Remote MCP server

An agent can edit a shared file through the self-hosted server with no browser open. A member signs it in with a one-use code from the Share dialog, and access can be revoked there. 32 of the 45 canvas tools run on the server. The rest need a browser and say so. The editor and the server now settle every edit with the same code, so an instance keeps an edited token value after it is shared. Older files are repaired when they open. Agent sign-ins do not expire until revoked. A member who becomes a Viewer can still revoke their own agents. A sign-in code stays spent even if another save fails during its exchange. An edit that an instance cannot store, such as moving or deleting one of its layers, is refused with an error. The [remote MCP decision](decisions/0007-remote-mcp.md) explains the design. [Browser tests](../apps/editor/e2e/remote-mcp.spec.ts), a [comparison with the editor's tools](../apps/editor/e2e/mcp-parity.spec.ts) and [settle tests](../packages/core/src/settle.test.ts) cover it.

## Video export and vectorizing

A frame with an animated shader or GIF exports as MP4 at a chosen length, size and frame rate. The browser encodes it, so WebCodecs is required, and there is no audio. An image fill can be traced into editable path layers with a preview first. Neighbouring colours are simplified separately, so thin gaps can show between them. Tests cover [video export](../apps/editor/e2e/video-export.spec.ts), [vectorizing](../apps/editor/e2e/vectorize.spec.ts) and the [traced outline](../apps/editor/src/vectorize.test.ts), which stays within 0.7 px of the source shape.

## Measured against Paper

Undo, drawing, zoom, page keys, alignment keys and flex now follow behavior measured in Paper's web editor. The [comparison](comparisons/2026-12-26-editing.md) records what matched, what changed and what still differs. It covers parts of several scenarios and all of none, so none is marked verified. The [gap audit](gap-audit.md) added 12 open scenarios.

## HEIC photos

HEIC and HEIF photos import through the decoder that the browser gets from the operating system. A browser without one says so and suggests JPEG. Photos up to 64 megapixels are turned upright and stored as JPEG, so a saved document needs no HEIC decoder. A photo with transparency becomes PNG. Files over 25 MB, sides over 16,384 pixels and photos in more than 1,024 tiles are refused. Transparency stored as a separate image inside the file is lost, and color profiles are ignored. [Browser tests](../apps/editor/e2e/heic-import.spec.ts) and [file reader tests](../apps/editor/src/heif-container.test.ts) cover it. Real photos were checked in Chrome on macOS.

## Live artwork and image tools

The artwork bar creates images, GIFs and SVGs through OpenRouter, with the selection as a reference, and can compare four models at once. It can also extract colors, remove a background and vectorize. The desktop app stores the key encrypted when the system has a keyring, and otherwise keeps it until the app closes, and the development server keeps it until it stops. The key never reaches the document or the page's storage. An MCP client must name a model and the user must confirm before anything is charged. The bar offers only shapes that every chosen model supports. If the target image changed or is gone when a paid result arrives, the result becomes a new layer. The same happens when the layer holds several copies of the image and its fills changed. Opening another file or losing edit access meanwhile still discards it. If OpenRouter's model list cannot be loaded, Draftroom assumes that every model supports all seven shapes. [Browser tests](../apps/editor/e2e/live-artwork.spec.ts) and [server tests](../apps/editor/server/openrouter.test.ts) use a local stand-in.

## Editing several layers and number fields

A stack has a grid of nine cells for its alignment, and a double-click on a cell spreads the children out. A text that is left empty is removed. N and Shift+N follow the artboards row by row, and Alt distances follow the rules measured in Paper. The inspector edits every selected layer at once and shows a dash where values differ. A label under the selection shows its size. Rectangles and ellipses can be switched without losing their corners. Frame settings still need a single selected frame, and mixed fills or shadows can only be replaced as a set. A component instance can override its text, fill, visibility, type style, opacity, border, corners, outline, shadows, filters and layout, and can follow a number variable or theme token of its own. Its size follows the main component. An override that stops fitting, such as separate corners on an ellipse, waits until it fits again. Number fields accept sums, percentages, units and changes such as `+10`, and X and Y of a rotated layer are its turned corner, as measured in Paper. Tests cover [several layers](../apps/editor/e2e/multi-inspector.spec.ts), [the size label](../apps/editor/e2e/selection-size.spec.ts), [the switch](../apps/editor/e2e/shape-switch.spec.ts) and [number fields](../apps/editor/e2e/number-fields.spec.ts).

## Text layout and shadow types

A Formatting panel beside the inspector sets alignment, case, wrapping, whole words and truncation with a live preview. Text can sit at the top, middle or bottom of its box, take an automatic line height, and be filled with placeholder writing that fits. Automatic line height is 1.2 times the size, rounded up to an even pixel, as measured in Paper. Shadows can follow the layer's box or its visible pixels. All of these edit every selected layer. Text pasted from Figma keeps its measured line height, because automatic would move it. An estimate is used when the clipboard has no measurement. Tests cover [text layout](../apps/editor/e2e/text-layout.spec.ts), [shadow types](../apps/editor/e2e/shadow-types.spec.ts) and [several layers](../apps/editor/e2e/multi-inspector.spec.ts).

## Menus, shortcut list and panel tabs

One table describes the commands that the menus, the shortcut list and the keyboard share. The digit keys for opacity and the type style keys still have their own handling. Right-click opens a menu on the canvas and on Layers rows. Ctrl or Command with right-click still picks a covered layer. The canvas menu also lists the layers under the pointer, selects the parent, sets the file thumbnail from an artboard and makes a component from any single layer. The [comparison](comparisons/2026-12-27-context-menu.md) lists what still differs from Paper. The left panel has Design, Components and Theme tabs, and Layers now lists back to front, as Paper does. Panning, zoom and agent animation preferences are saved in the browser. Shift+Command+E repeats the last successful export of the selected layers, except video, which needs a single layer. The settings belong to one file, room or desktop document. An unsaved desktop document keeps them with its tab, and saving copies them to the new file. An export that finishes after the save counts for the new file. Option+Command+R exports an animated layer as video, and a still GIF does not count as animated. Tests cover [menus](../apps/editor/e2e/context-menu.spec.ts), [shortcuts](../apps/editor/e2e/shortcut-list.spec.ts), [tabs](../apps/editor/e2e/panel-tabs.spec.ts), [preferences](../apps/editor/e2e/navigation-preferences.spec.ts) and [export keys](../apps/editor/e2e/export-shortcuts.spec.ts). Real Mac keyboards are untested.

## Canvas behavior measured in Paper

On 2026-12-27 one script drove both editors through about 35 scenarios. The differences it found in zooming, handles, snapping, stacks, selection, drawing, layer order, text styles, new fills and effects, and the pen are fixed. The two reports, [canvas](comparisons/2026-12-27-canvas.md) and [layout and drawing](comparisons/2026-12-27-layout-and-drawing.md), list each one with what is still different or unmeasured. The [browser tests](../apps/editor/e2e/canvas-parity.spec.ts) use the measured values. Text saved with automatic line height can become slightly taller or shorter, because the rule changed.

A small live OpenRouter request made one image on the same day. An account that blocks a model's providers now gets a message that says so.

## Gradient options, baselines and saved exports

Gradients mix in sRGB, OKLAB or OKLCH and have midpoints, radial sizes and even spacing. Stops and centers can lie outside the layer, as they do in Paper after a turn. SVG and PDF files cannot name those color spaces, so exports spell the colors out in extra stops. A stack can align its children to their first or last baseline.

A layer keeps a list of exports, each with a format, a size and a file suffix, and one button or Shift+Command+E writes them all. The desktop app asks once for a folder and never replaces a file in it. In a shared file the whole list is one value: if two people change it at the same moment, the later change wins, as with shadows and filters. Tests cover [gradients](../apps/editor/e2e/gradients.spec.ts), [baselines](../apps/editor/e2e/flow.spec.ts), [saved exports](../apps/editor/e2e/export-list.spec.ts), [PDF colors](../apps/editor/e2e/mcp-pdf.spec.ts) and [the desktop folder](../apps/editor/e2e/desktop.spec.ts).

## Copies, names and frames measured in Paper

Pasted copies now land where Paper puts them: on the original, in the middle of a frame or the view, or beside a copied artboard. Shift+click in Layers adds a range and Ctrl or Command with a click toggles a row. A text layer is named after its words, and it grows from its aligned edge while someone types. Shift+F turns a plain rectangle into a frame. The reports on [the clipboard and layer list](comparisons/2026-12-27-clipboard-and-layer-list.md) and [text, sizing and the inspector](comparisons/2026-12-27-text-sizing-and-inspector.md) list the measurements and what stays different. Tests cover [the clipboard](../apps/editor/e2e/clipboard.spec.ts), [selection](../apps/editor/e2e/selection.spec.ts), [text and frames](../apps/editor/e2e/paper-behavior.spec.ts) and [names](../packages/core/src/text-names.test.ts).

Words pasted from another app become one text layer in the middle of the view. Words copied from a web page lose its colors and sizes, unless the copy also has boxes, pictures or tables. Padding and gap handles stay under the pointer, and Shift stops them at multiples of 8. The [comparison](comparisons/2026-12-27-pasting-fitting-and-nesting.md) lists the measurements, including fitting, filling, wrapping, alignment and dragging into frames, which already matched. Tests cover [pasting](../apps/editor/e2e/paste.spec.ts) and [the handles](../apps/editor/e2e/gap-padding-handles.spec.ts).

The open text editor has its own undo: one step per burst of typing or per format. Leaving it makes one step in the file. Pasted words take the style of the text that was selected last. A pasted or dropped picture arrives at the size it has on the screen, so 160 × 90 pixels become 80 × 45 on a 2x display. The [comparison](comparisons/2026-12-27-text-editing-and-pictures.md) has the measurements. Tests cover [text undo](../apps/editor/e2e/rich-text.spec.ts) and [pictures](../apps/editor/e2e/paste.spec.ts).

Selecting a layer opens the layer list as far as that layer, and **Collapse all** keeps the selected branch open. Each page remembers its selection. Dashed lines show the sides a selected layer is pinned to. Page dividers can be dragged and duplicated, and the page list folds. The [comparison](comparisons/2026-12-27-layer-list-and-pages.md) has the measurements. Tests cover [the layer list](../apps/editor/e2e/folding.spec.ts), [pages](../apps/editor/e2e/pages.spec.ts) and [pins](../apps/editor/e2e/flow.spec.ts).

The desktop app can also set up Antigravity and fx. The MCP panel has three example prompts to copy. A [comparison](comparisons/2026-12-27-shaders-components-and-generation.md) covers shaders, components, pasted HTML, generated artwork and connecting an agent.

Copied code matches the canvas and pastes back with its vectors, pictures and text. It names theme tokens and number variables with their present value as a fallback, and pasting links them again when the file has the same token. It keeps fill blend modes, hidden border sides and the settings of still shaders. A token named like a Tailwind default takes Tailwind's value on a page without the exported theme. Color tokens on vector paths, opacity tokens on gradient, picture or shader fills, and whole type styles are not in the code. Live shaders are skipped on paste, and a frame smaller than its padding still looks different.

## Tokens, fills and comments in shared rooms

The Theme tab has the 11 token types of Tailwind CSS 4, and a layer or an instance can link its values to them. An instance can link its own width and limits to a token too, and the main component keeps its size.

Each fill has its own blend mode and keeps its identity in a shared room, so two people can reorder, add, remove and recolor fills at once. A single fill offers 16 modes. Plus Lighter stays for whole layers, because CSS cannot apply it between fills. A border can hide one side and keep its values. An instance's changed fill is still one value in a room.

An app takes a full copy of a room when its server was updated, and waiting edits follow the server's fill names. If it is unclear which fill an edit was for, that edit is dropped. An opacity token stays with its fill, and links of different properties merge. Older servers hold these edits back until they are updated. Undoing the deletion of a fill brings back its token and its place. One element can bring in at most 64 fills. The tests are in [updated servers](../apps/editor/src/updated-server.test.ts) and [links in rooms](../apps/editor/src/link-room.test.ts).

A comment thread can be deleted, marked as unread and linked to. People who share a room link can delete a thread only while it has no replies. Apps and servers now state a room version, so each knows what the other can read. Update a server before its apps. Raise `ROOM_VERSION` with every new message, field or operation.

A pasted drawing stays outside the page's document, so nothing in it can run or load. A middle click on Linux no longer pastes the selected text onto the canvas.

Layers can be dropped at a place inside a stack and dragged and renamed in the layer list. Several layers keep their list order, a loose layer joins a stack only when the dragged one does, and a drop between grid cells goes before the next cell. `stack-drops.spec.ts` and `layer-list-drag-rename.spec.ts` cover it.

## Desktop links and offline edits

A link whose tab closes no longer ends the desktop app or blocks later links. A better link raises an open tab's access and never lowers it. Linked pages wait for their room, and repeated links are limited. Rooms chosen in a browser tab stay there. The desktop app says when someone must sign in there.

Unsent edits and comments are saved by server and room. Older ones are sent only when their server is certain or the person confirms it. Someone who is already a member cannot sign the desktop app in with their own address yet, because servers do not invite a member twice. Next is a sign-in method on the server. See [the decision](decisions/0008-links-and-offline-edits.md). `desktop.spec.ts` and `offline-edits.spec.ts` cover it. macOS, Windows and really registered `draftroom://` links are untested.

## Percent sizes and Stretch pins

A Relative side is a share of the parent's content box. A Stretch pin saves the exact percentages it leaves free on both sides, so resizing a parent and back gives the first box again, also past a limit. Edits start from the size on screen. One core rule makes a Fit stack Fixed when a child becomes Relative, for commands, components, agents and rooms. A percentage and a width token replace each other. Copied code and HTML keep percentages, and import keeps one only when it draws the measured size. The hosted server cannot measure and uses saved sizes. See the [share tests](../packages/core/src/percent-shares.test.ts), [token tests](../packages/core/src/percent-tokens.test.ts) and [browser tests](../apps/editor/e2e/percent-layers.spec.ts).

## Components tab

Click a component, press Enter or drag it to add an instance. Shift+Enter adds it to the selected frame. A frame that would contain itself is refused. Pictures in the list are still, fit everything the main draws, and are drawn only while the tab is open. A cancelled drag adds nothing, and the keyboard stays in the list after Rename and Delete.

Deleting or detaching a component inside a variant keeps the text typed on instances. Undo in a shared room restores the link and keeps other people's edits. An instance stays independent when overrides cannot hold such an edit, for example an added layer. The [placing tests](../apps/editor/e2e/component-placing.spec.ts), [picture tests](../apps/editor/e2e/component-pictures.spec.ts) and [removal tests](../packages/core/src/component-removal.test.ts) cover this. Dashboard cards still draw live shaders, and repairing a damaged file whose components contain each other still drops slots.

## File dashboard

Files have a menu, a name field in place and a list view with created and edited times. Commands on a selection change only visible files, focus moves to the next file after one is removed, and a failed change names its reason. `dashboard.spec.ts` covers it.

In the desktop app, a file keeps its own place on disk, so saving a copy no longer writes over the original. The recovery file of a tab holds all files of its dashboard. They stay protected while the tab joins, reloads in or leaves a room, and the content of a room is never written to it. `desktop.spec.ts` covers a reload, a page crash, an app crash and a room. Changes from about the last 120 ms before a crash can be lost, and unread marks on comments in desktop files are lost on reload.

## Masks, strokes and underlines

PDFs show combined masks and small mask images as the canvas does. Such a mask becomes an image, while the text and paths it covers stay vector and selectable. An image mask can show a faint edge line in a PDF. The opacity of a selection color also fades colored words, and underline opacity keeps each text's color. The stroke order, shadow and text settings work from the keyboard.

In a shared room, every extra style and its switch is a separate value, so two people can change different styles at once. An instance's extra styles are still one value. The room version is 3, which also covers percent sizes and Stretch pins: an older app asks for a reload and keeps its unsent edits. Tests cover [masks](../apps/editor/e2e/other-styles.spec.ts), [strokes and underlines](../apps/editor/e2e/stroke-underline.spec.ts), [selection colors](../apps/editor/e2e/selection-colors.spec.ts) and [rooms](../packages/core/src/collab-styles.test.ts).

## Theme tab

The Theme tab shows every token in one list with search, foldable groups and a window for each token, as Paper does. A starter theme adds 84 tokens with the values of Tailwind CSS 4. Only visible rows are drawn, so a list with 1,000 tokens stays small in the page.

The review found keys that reached the canvas, drafts lost on Escape, saves that overwrote another person's change, slow parsing and lost values on paste. These are fixed. A paste of 256 KB of empty blocks took 7.4 seconds and now takes 22 ms. Pasting over 2,000 tokens on 5,000 layers took 4.3 seconds and now takes 34 ms. A normal paste of 2,000 tokens went from 26 to 202 ms, because complete tokens are now checked.

Known gaps: color tokens hold opaque colors only. CSS without Draftroom's comment restores values, not links, modes or type styles, and an unknown font in it is taken for a Google font. A help line on the canvas that starts with a known prefix, such as `--text-`, is read as a token.

Tests: [list](../apps/editor/e2e/theme-tab.spec.ts), [keyboard](../apps/editor/e2e/theme-tab-focus.spec.ts), [window](../apps/editor/e2e/theme-tab-window.spec.ts), [two people](../apps/editor/e2e/theme-tab-room.spec.ts) and [paste](../packages/core/src/token-paste.test.ts).

## Shader presets, panels and gallery

All 30 shaders start from the Default preset of the library, version 0.0.84. Files, clipboards, instance overrides, room edits and HTML saved before that keep their old look. [A document from the older version](../packages/core/src/fixtures/shaders-before-presets.json) guards this, and 510 drawings of 302 old fixtures were identical in both versions.

The panel shows Blending, Presets, Image or Shape, Parameters, sections that open with +, Transform, colors and Fill. The canvas follows a slider drag, which saves one undo step on release. The dropper fills the colors from a picture or shader, and takes one color from anything else. S opens the gallery with search and previews, which keeps every key.

A shader color can follow a color token. Token changes, one or many at once, recolor linked shaders without sending a fill, so edits by several people stay. This needs room version 4. The server shows older apps plain colors and restores the links in their edits. An older app's edit made before a token change reaches it can still drop the link.

Tests: [links](../packages/core/src/shader-links.test.ts), [older apps](../packages/core/src/older-app.test.ts), [old files](../packages/core/src/shaders.test.ts), [panels and rooms](../apps/editor/e2e/shader-panels.spec.ts) and [the gallery](../apps/editor/e2e/shaders.spec.ts).

## Component slots

A frame inside a main component or variant can be a slot, called `children` or by a name of its own. Each instance fills it with ordinary layers, so drawing, exports, comments and copying need nothing special. An untouched slot shows the content of the main component. An emptied slot stays empty, and **Reset slots** brings the main content back. Switching variants keeps content in slots of the same name.

The review found that losing a slot with a nested instance made a file that could not be saved, and that layers jumped to the corner of the page in rooms. One rule now moves such layers beside the instance, in files and rooms, at the same place, turn and size. An edit that would give an invalid file is refused with a reason. Random runs with hundreds of steps check that every layer exists once and that the file can always be saved.

Slots need room version 6. An older app leaves such a room with a request to update and keeps its unsent edits. See [the decision](decisions/0002-collaboration.md).

Known gaps: in rooms, layers rescued from wrapped stacks and grids get an approximate place. They do not take over the opacity or lock of the instance. A component put into its own slot gives a general error. Renaming a slot does not rename it in the other variants.

Tests: [slots](../packages/core/src/content-slots.test.ts), [rescue](../packages/core/src/content-slot-rescue.test.ts), [random edits](../packages/core/src/content-slots-random.test.ts), [the editor](../apps/editor/e2e/component-slots.spec.ts) and [lost slots](../apps/editor/e2e/component-slot-loss.spec.ts).

## Paper Mono, pin lines and page selection

Paper Mono comes with Draftroom under the OFL-1.1 license and is the mono font of the starter theme. It has the weights 100 to 800 and no italic. Files that use JetBrains Mono stay as they are. The font loads when a document uses it, and an export embeds only the weights in use.

The dashed lines from a pinned layer to its frame now follow a scrolled frame, and a layer that touches the edge has none. Each page keeps its selection while the file is open. Undo to another page no longer replaces the selection of the page that it leaves.

Tests: [paper-details.spec.ts](../apps/editor/e2e/paper-details.spec.ts), [pin-lines.test.ts](../apps/editor/src/pin-lines.test.ts) and [page-views.test.ts](../apps/editor/src/page-views.test.ts).

## Color picker

One floating picker edits fills, borders, outlines, shadows, gradient stops, text, the page, selection colors, tokens and shader colors. It writes only what was edited, so mixed layers keep their other values and token links stay. In a shared room it follows its paint, or closes when that paint is gone.

The review found lost text edits, colors that landed on the wrong item and slow drags. These are fixed. With 1,000 layers, a move in the color area took 52 ms and now takes 17 ms, which is one frame at 60 Hz.

Known gaps: the picker for selected text does not change its opacity, and shader colors are sRGB only. After a drag in the token window, the canvas shows the old color until the window closes. A direct comparison with Paper is pending.

Tests: [paints](../apps/editor/e2e/color-picker-paints.spec.ts), [text](../apps/editor/e2e/color-picker-text.spec.ts), [two people](../apps/editor/e2e/color-picker-room.spec.ts), [shaders](../apps/editor/e2e/color-picker-shaders.spec.ts) and [the token window](../apps/editor/e2e/theme-tab-window.spec.ts).

## Paint order and sampling several colors

Fill, shadow and filter rows share one drag handle with a landing line. Escape cancels a drag, and the arrow keys move a row from its handle. A fill keeps its opacity, blend mode, visibility and token link, and an open color picker stays with it. Outside a room the editor names fills with the same matching that rooms use.

Holding Shift with the eyedropper adds colors to a gradient until a plain click or Escape. Someone else's change to another layer does not end it. A change to the layer that is being painted does, with a notice. The canvas keeps a color picked in the token window until the window saves or is discarded. Characters selected in a text have their own color opacity.

Shadows have no names in the file, so moving a shadow still closes its color picker. A comparison with Paper is pending.

Tests: [paint-order-and-dropper.spec.ts](../apps/editor/e2e/paint-order-and-dropper.spec.ts), [fill-order-room.spec.ts](../apps/editor/e2e/fill-order-room.spec.ts), [fill-ids.test.ts](../apps/editor/src/fill-ids.test.ts) and [eyedropper-targets.test.ts](../apps/editor/src/eyedropper-targets.test.ts).

## Large files

With 5,000 layers, an edit keeps the page busy 2.6 to 7.7 times less than before, alone and in a room, measured without the layer list. Only changed layers are checked, written and compared. Unchanged layers stay the same objects, so the canvas skips them and undo steps share them. After 90 edits the page uses 25 MB instead of 70 MB. Saving still happens at once, with every check of the document. Random tests compare each shortcut with the full check.

Known gap: a room is copied whole into browser storage after each confirmed edit.

Tests: [checking](../packages/core/src/checked-sheet.test.ts), [writing](../packages/core/src/design-writer.test.ts), [rooms](../packages/core/src/room-reuse.test.ts) and [the saved room](../apps/editor/src/collab-storage.test.ts).

## Long layer lists and the browser address

From 100 rows on, the layer list mounts only the rows near the visible part, and it keeps dragged, renamed and focused rows. With 5,000 layers, selecting a row took 325 ms and now takes 74 ms, and starting a rename went from 8 seconds to 0.1. The visible rows, the rename field and the drop target stay in place when someone else changes, moves or folds layers above them. A rename that someone else interrupts shows the typed name in a notice.

In a browser, the address follows the open file or room, its page and a single selected layer, so a reload returns to the same place. A pasted link to another shared file stays in the address until a reload opens it. [The decision](decisions/0008-links-and-offline-edits.md) has the rules.

Known gaps: the list was not tried in Safari or with VoiceOver.

Tests: [long lists](../apps/editor/e2e/layer-list-large.spec.ts), [two people](../apps/editor/e2e/layer-list-room.spec.ts), [icons and address](../apps/editor/e2e/layer-list-and-address.spec.ts) and [reloads](../apps/editor/e2e/address-reload.spec.ts).

## Panels, dashboard, menus and combined PDF

The left panel and the page list can be resized with the pointer or the arrow keys, and a double click restores the default. The sizes stay in the browser, outside the document and undo.

The dashboard has a **Recents** view, and folders have a menu and accept dropped files and folders. New files get a random two-word name. **Copy theme** and **Paste theme** are also in the canvas, page and main menus. In the desktop app, Ctrl/Command+L copies a link to the open file or shared room without its credentials.

Several selected frames export as one PDF in canvas order or as separate files. Several artwork requests can run at once, each can be canceled, and a double click pays only once. Removing the picture of a shader leaves it empty. It stores a transparent pixel, so older apps read these files too.

Known gaps: Command+L was not tried on a Mac, and a comparison with Paper is pending.

Tests: [panel sizes](../apps/editor/e2e/panel-resize.spec.ts), [the dashboard](../apps/editor/e2e/dashboard-recents-folders.spec.ts), [themes](../apps/editor/e2e/theme-copy.spec.ts), [links](../apps/editor/e2e/desktop-copy-link.spec.ts), [combined PDF](../apps/editor/e2e/combined-pdf.spec.ts), [artwork](../apps/editor/e2e/live-artwork.spec.ts), [shaders](../apps/editor/e2e/shader-panels.spec.ts) and [sizes](../apps/editor/e2e/selection-size.spec.ts).

## Placement styles

Margins, flex sizing, order, z-index, size limits, aspect ratio and translations from HTML and agents are kept as extra CSS and listed under **Other styles**. The position of a free layer includes its margins and translation. These styles leave with a layer that is dragged out of a stack, and move to a frame that is wrapped around it. The sizing menu shows Fill or Flex when flex sizing decides the size. In a shared room they need room version 5.

Older files with em or rem in `clip-path` or `mask-size` now look the same on the canvas as in their exports, and a layer with an aspect ratio and Fit follows its ratio. The saved data does not change.

Known gaps: Fill can go below its content, and `align-items: stretch` is not passed on to imported children without a size. A shrinking stack with padding can be a few pixels off. A frame around a turned layer takes more room than the layer did.

Tests: [layout](../apps/editor/e2e/item-styles-random.spec.ts), [commands](../apps/editor/e2e/item-styles-commands.spec.ts), [editing](../apps/editor/e2e/item-styles-editing.spec.ts) and [exports](../apps/editor/e2e/item-styles-export.spec.ts).

## Local files in several tabs

Every browser tab saves the file it shows, and a reload opens that file again. Names, folders and the archive are shared by all tabs. If two tabs change the same file, both versions stay. Leaving a shared room makes a new file or updates the file that was shared, and undo in a room stops at joining it.

Data from earlier versions opens unchanged. After the first change, an earlier version shows only one file and does not save. See the decisions on [storage](decisions/0009-one-place-per-file.md) and [leaving a room](decisions/0008-links-and-offline-edits.md).

Known gaps: two tabs that change one file's entry in the list within milliseconds can lose one change. Comment images that exist only on a room's server are not copied when leaving.

Tests: [several tabs](../apps/editor/e2e/tab-files.spec.ts), [random orders](../apps/editor/e2e/tab-files-random.spec.ts), [rooms](../apps/editor/e2e/leave-room.spec.ts) and [storage](../apps/editor/src/local-files.test.ts).

## Color tokens on every color

Every color can follow a color token through one shared control with a searchable menu. Creating and linking a token is one undo step. Switching a mode or deleting a token never changes a color by itself. The control works with the keyboard alone and keeps the focus after detaching. Exports use CSS variables with the color as fallback, and linked gradients look the same as on the canvas.

A room never reads the color stored beside a link. Whoever ends a link writes the color it showed, and deleting a token ends its links for everyone at once, also for older apps. 1,000 random rooms with two and three people matched the same edits in a local file.

Rooms use version 7 for the new links ([decision](decisions/0002-collaboration.md)). An older app is asked to update while a room uses them, and can join again after the linked layers, fills or pages are deleted.

Known gaps: apps before version 4 show a linked shader in an instance with another mode in the main component's color. When two people edit the same border, outline, text stroke or shadows at once, the last edit wins. Styles with links cannot be pasted into earlier versions.

Tests: [keyboard](../apps/editor/e2e/color-token-keyboard.spec.ts), [controls](../apps/editor/e2e/color-tokens-everywhere.spec.ts), [rooms](../apps/editor/e2e/color-tokens-room.spec.ts), [links in rooms](../apps/editor/e2e/color-token-room-links.spec.ts), [ended links](../packages/core/src/lost-color-links.test.ts), [random rooms](../packages/core/src/color-rooms-random.test.ts), [modes and deletion](../packages/core/src/color-link-modes.test.ts), [links](../packages/core/src/color-links.test.ts) and [exports](../apps/editor/e2e/copied-code.spec.ts).

## Local fonts, thumbnails and placeholders

Pictures and exports embed only the characters they use from installed fonts, including those a browser asks for by itself, such as mirrored signs, other letter cases and joined accents. A font that Draftroom does not fully understand is used whole. In 5,840 random texts over 73 fonts the reduced font drew exactly like the whole one. HTML and SVG leave out fonts that are damaged, whose license forbids embedding or cannot be read, or that are over 4 MB, and the message names them. PDFs use installed fonts of any size. Fonts allowed in the browser return after a reload.

The desktop app reads font collections, starts before the fonts are listed and keeps thumbnail choices in `thumbnails.json` in its profile. It can keep the Figma token in the system keyring. Pictures show a placeholder while they load, and generated artwork lands where its placeholder was. Unreadable pictures in a batch are named and the others are placed, even when someone else edits meanwhile. Agents can switch the page in an open tab and export WebM.

Known gaps: a Chinese, Japanese or Korean font still adds about 740 KB, and CFF2, color, AAT, WOFF and WOFF2 fonts are embedded whole. The canvas does not mark a damaged font as missing. Rotation from EXIF is read in JPEG only for the placeholder. A file moved to another disk starts without its thumbnail choice. Real keyrings and font collections on macOS and Windows were not tried.

Tests: [local fonts](../apps/editor/e2e/desktop-local-fonts.spec.ts), [browser fonts](../apps/editor/e2e/browser-local-fonts.spec.ts), [collections](../apps/editor/e2e/desktop-ttc.spec.ts), [thumbnails](../apps/editor/e2e/desktop-thumbnail.spec.ts), [placeholders](../apps/editor/e2e/image-placeholders.spec.ts), [Figma token](../apps/editor/e2e/desktop-figma-token.spec.ts), [page switch](../apps/editor/e2e/mcp-switch-page.spec.ts), [font comparison](../apps/editor/e2e/font-subset-pixels.spec.ts) and [imports in a room](../apps/editor/e2e/image-import-room.spec.ts).

## Canvas habits and path editing

A path drawn with the pen gets an SVG container that acts as one drawing. A click selects the container and a drag moves it. It always fits its paths, and it goes away with its last path in the same undo step. Exports show the whole stroke. The pen starts a new drawing instead of adding to a covered one. Imported SVGs keep their own rules. While editing points, P continues the path and M moves points.

Typing is saved after two seconds without a key, at least every ten seconds, and at once when the page is left. A crash can lose those few seconds. Moves, sizes and styles that other people change while someone types stay and show. An emptied text is removed, and typing that is taken back leaves undo and redo as they were. If the text or its frame is deleted meanwhile, a message shows the typed text.

Outlines hide for a moment while nudging, undoing, redoing and changing Selection colors. Ctrl or Command keeps the children of a resized frame in place, and makes a dropped layer Absolute, also inside its own stack. A held second press drags the inner layer. Floating windows can be dragged by their title, and Enter never closes one that holds something typed.

Known gaps: two people who type in the same text at the same time still overwrite each other. Two people who each delete one of the last two paths of a drawing at the same moment can leave an empty container. The inspector shows the fill and stroke of a drawing only after a path inside is selected. Sharp stroke corners can be cut in exports, as with a path alone. The pen cannot split a path.

Tests: [drawings](../apps/editor/e2e/drawings.spec.ts), [saving text](../apps/editor/e2e/text-saving.spec.ts), [text in rooms](../apps/editor/e2e/text-room.spec.ts), [canvas habits](../apps/editor/e2e/canvas-habits.spec.ts) and [rooms](../apps/editor/e2e/canvas-habits-room.spec.ts).

## Instances with their own size

An instance and the layers inside it can have their own size. Drag a handle, type a size or choose a sizing mode. The content follows its pins as in the same detached frame, during the drag and after it, in one undo step. **Reset size** returns to the main component's size. Editing the main component leaves own sizes alone. Files from before this feature open unchanged: none of 1,440 old states moved. Rooms use version 8 for the new sizes ([decision](decisions/0002-collaboration.md)).

Known gaps: a Stretch pin can differ from the frame by 1 px. A layer inside an instance cannot be moved without resizing it. Code for a linked component says that the size is missing but does not contain it.

Tests: [own sizes](../packages/core/src/instance-own-size.test.ts), [handles and rooms](../apps/editor/e2e/instance-own-size.spec.ts) and [size fields](../apps/editor/e2e/instance-size.spec.ts).

## Large files with many instances

Component instances that an edit does not touch are no longer rebuilt. With 5,000 layers and 300 instances, a nudge went from 192 to 91 ms alone and from 358 to 178 ms in a room. [Random tests](../packages/core/src/settled-instances-random.test.ts) compare the short path with the full one.

Known gaps: in a room, a nudge with instances takes about 1.1 to 1.5 times as long as without them. Moving a frame that holds instances, or editing a main component, still rebuilds those instances.

## Copying from web pages

A browser extension copies an element, the visible area or a full page, and Draftroom pastes it as layers. The extension and the editor measure and clean with the same package, and imported HTML files and saved pages use it too. It is not published anywhere.

Draftroom does not copy what is inside fields and editors, but the copy can show how long it is. If the page shows your text anywhere else, such as in a preview, a greeting, a chat or a list, it may be copied. Check a copy of a private page before you share it. Draftroom hides whole values of three or more letters, or two in Chinese, Japanese and Korean, where it finds them. It also hides words of four or more letters and numbers of four or more digits. Other spaces, signs, accents or capitals do not matter, and neither does a number written as an amount, a time or in pairs, nor a name with ł or ø in plain letters. Names of picked files count as typed text.

Escape, a second click or leaving the page cancels a copy, and a copy that takes longer than ten seconds is given up. A page can neither start nor read a copy, but it can put something else on the clipboard afterwards.

Pasted snapshots, HTML and SVG are checked before the browser does the work. Slow styles are left out with a note, and the lines and distances of ordinary long lists stay. Text that changes its direction too often is refused. A live copy holds at most 5,000 elements and texts. One import adds at most 10,000 layers, and a browser can save about 9,000 simple ones. Several files are checked together, also when the browser is almost full. From a page with 10,000 elements the first 2,774 are copied, and a message says so.

Known gaps: skewed boxes stay straight, repeating gradients become one color and border images are missing. A class set by a script, the width of a control or a strength bar can still tell a choice or a length. Initials, names of two letters, words written together without a sign or capital between them, dates in another notation, reversed or encoded text and text drawn into a canvas are not recognized. Pasted HTML loads the addresses of its pictures, because layers store the pictures themselves. The shortcut was not tried on macOS or Windows, and a comparison with Paper is pending.

Tests: [pictures](../apps/editor/e2e/snapshot-pages.spec.ts), [safety](../apps/editor/e2e/snapshot-safety.spec.ts), [clipboard](../apps/editor/e2e/snapshot-clipboard.spec.ts), [sizes](../apps/editor/e2e/snapshot-size.spec.ts), [the extension](../apps/editor/e2e/snapshot-extension.spec.ts), [privacy](../apps/editor/e2e/snapshot-privacy.spec.ts), [cancelling](../apps/editor/e2e/snapshot-cancel.spec.ts), [limits](../apps/editor/e2e/snapshot-limits.spec.ts), [random input](../apps/editor/e2e/snapshot-fuzz.spec.ts) and [the desktop app](../apps/editor/e2e/desktop-snapshot.spec.ts).

## Styles for a whole SVG

An SVG is a group with at least one path and nothing but paths and groups. It has its own fill, border, outline, corners and shadows. Any other group stores these styles without drawing them, and the status line says so when an edit hides them. One rule serves the canvas, exports, code, agents, components and rooms.

Random tests compare rooms, local files and undo, and run the editing commands in a styled and a plain SVG. Older versions refuse files where a group has shadows, separate corners, gradients or `drawing: false`. Next: keep token links in Copy as SVG.

## Next

All 166 scenarios have a passing product test. Five are verified against Paper: zoom, zoom to fit, marquee selection, pasting from Figma and number fields. The [inventory](parity.json) lists the rest.

1. Close the gaps that the audit found on 2026-12-27. See [the gap audit](gap-audit.md).
2. Finish the comparisons and the audit in Chromium-based browsers. The owner dropped the Safari run on 2026-12-26.

On 2026-12-26 the owner decided that selection changes stay out of undo, that different quick edits stay separate steps, and that the current defaults stay: agent sign-ins do not expire, Google Fonts are on, new files use version 2 and the desktop app recognizes approved agents by name.
