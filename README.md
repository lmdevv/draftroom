# Draftroom

Draftroom is an independent, MIT-licensed design editor built with TypeScript, Effect and React. It runs in a browser and as a desktop app. A file can be shared for editing together, with comments. Team workspaces are planned for later.

## Run locally

Use Node 24 and pnpm 12.9.0. The optional Nix shell provides development tools on Linux (x86-64 and ARM64) and Apple Silicon. Other platforms can use Node and pnpm directly.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the local URL Vite prints. The starter poster is editable. Choose New document for an empty canvas. Draw a frame with F, then draw a rectangle, ellipse or text layer inside it with R, O or T. Press V to select. Shift-click adds to a selection. Double-click text to edit it directly. Press Escape to commit. Use the right panel to edit properties.

Press **P** to draw a path. Draftroom puts it in an **SVG** container, which moves as one layer, always fits its paths and goes away with its last path. A path that you start inside a visible drawing joins that drawing. Click for corners or drag to create a smooth point. Backspace removes the last point. Press Enter or click the last point to leave the path open. After three points, click the first point to close and fill the shape. Escape discards the unfinished drawing.

Double-click a drawing to select a path inside. Double-click a path or select it and press Enter to edit its points. Click a segment to insert a point or drag the segment to bend it. Drag a point to move it and press Delete to remove it. Double-click a point to switch between a corner and a curve. Drag a handle with Alt or Option to leave the other handle in place. Escape cancels a drag or exits editing. Points snap to half pixels when pixel snapping is on. While you edit points, press **P** to continue the path from the end you selected, or from its last point, and **M** to move points again.

Use **Fill** and **Stroke** to change a path’s colors and line weight. Select the path and choose **SVG** under **Export** to download it with the full stroke.

Press F to see phone, tablet, desktop, presentation, smartwatch, paper and social media sizes in the right panel. Open a group and pick a size, or enter whole pixel dimensions from 1 to 10,000 and choose **Create artboard**. The new frame appears in the middle of the view, or to the right of artwork in its way. Select a frame and choose **Layout** in the inspector to give it one of these sizes later. Use **Fill** to change its background. To nest a frame inside another, press F and drag inside the parent.

Each visible top-level frame has an artboard title. Drag the title to move the frame and its contents together, even over another frame. Double-click to rename it. Enter, Escape or a click elsewhere keeps the new name. Open **Artboards** beside **Layers** and choose a title to fit it in view. You can also use the arrow keys and Enter. Press N or Shift+N to go to the next or previous artboard, row by row. The first press shows the artboard of the selected layer. Locked artboards are view-only.

Drag on empty canvas to select several layers. Shift adds to the selection. Hold Ctrl or Command to reach into groups or start a selection rectangle inside a frame. Use Ctrl or Command with right-click to pick a layer under another. Enter selects children, Escape goes up a level, Shift+Escape clears the selection, and Tab or Shift+Tab cycles through siblings.

The hover outline shows what a click will select. A nested frame or group stays together until you select a layer inside it. Hold Ctrl or Command to target the innermost layer. Shift-double-click adds it to your selection. For that behavior by default, clear the selection and check **Deep selection** in the right panel. The setting stays in this browser. Dragging a selection rectangle inside a frame still requires Ctrl or Command. Double-click, hold and drag to move an inner layer in one gesture.

Use Ctrl or Command with A to select siblings. Add Shift to select the other siblings. Ctrl or Command with Shift and L toggles locking. Use H in place of L to toggle visibility. Locked and hidden layers stay accessible from Layers.

Press Alt or Option with L to collapse every branch on the current page except the one with the selected layer. Selecting a layer on the canvas opens its branch. The dot beside a closed branch marks a selection inside it. Use the button beside **Layers** to expand the whole tree. Each page remembers its folds until you reopen the file.

Double-click an editable row in **Layers**, or select one editable layer and press Ctrl or Command with R, to rename it inline. The shortcut opens the **Design** tab, expands folded parents and scrolls the row into view. Enter, Escape or leaving the field keeps the typed name in one undo step (an empty name keeps the old one), and Tab or Shift+Tab moves to the next or previous visible row without changing the selection. You can also edit the name in the inspector.

The address bar follows the open file or shared file, its page and a single selected layer, so a reload brings you back to the same place. If you paste a link to another shared file into an open tab, reload the page to open it.

Press `]` to bring selected layers to the front or `[` to send them to the back. Add Ctrl or Command to move one step. Ctrl or Command with Alt or Option and Up or Down also moves one step. The inspector’s **Order** controls act on the same selection. Each layer stays in its own frame.

Hold Space and drag to pan. Hold Z and click to zoom in at the pointer. Add Alt or Option to zoom out. Release Z to resume drawing with the same tool. On Windows and Linux, Ctrl+Space also activates zoom.

Press Shift with period or backslash to minimize the interface. The header, drawing tools and zoom controls stay visible. The inspector opens while a layer is selected, and the button beside the file name switches pages. The button at the end of the zoom controls restores the panels. Press Ctrl or Command with period to hide all controls, then use the same shortcut to return to the previous view.

Scroll to pan. Hold Shift to pan horizontally or Ctrl or Command to zoom at the pointer. Clear the selection and check **Scroll to zoom** to use vertical scrolling for zoom instead. **Invert wheel zoom** reverses that direction. Both settings stay in this browser and are also in the zoom menu, beside the zoom percentage. Pinch zoom keeps its direction, and scrolling over a scrollable frame still moves its contents.

Shift+1 fits the drawing. Shift+2 or **Zoom to selection** frames the selected layers. Ctrl or Command with 0 restores 100% zoom.

At 600% zoom and above, **Pixel grid** shows individual document pixels. Toggle the grid with Ctrl or Command and the apostrophe key. The setting lasts until you reload the tab. Grid lines stay out of exported images.

Drag or resize artwork near a sibling or its parent to align edges and centers. Pink lines show the alignment. Matching distance labels appear when you repeat a gap or center a layer between two others. Hold Ctrl or Command during the drag to bypass smart guides. Release it to resume snapping without moving the pointer. Alt or Option copies can use their originals as spacing references.

Select a frame and click **+** beside **Layout guides** to add columns, rows or a square grid. Change the margins, gutters, count or cell size, then set the tint and hex color. The frame saves each set and its visibility. **Shift+G** toggles all guides for the current view. Visible guides snap free-positioned children as you move or resize them. Hold Ctrl or Command to bypass snapping. Guides stay out of artwork exports.

The zoom menu also holds **Zoom centers selection**, which keeps the selected layers in the middle while you zoom with buttons or keys, and **Right-click to pan**. With that on, drag with the right button to pan and click without dragging to open the menu. Click the logo for the main menu, where **Reduce agent animations** stops the pulse beside a connecting agent. The system’s reduced motion setting does the same.

Press Ctrl or Command with Shift and `?` for a list of every shortcut. Search by name or key. The canvas stays usable while the list is open.

**Snap to pixels** works at any zoom. Press Ctrl or Command with Shift and the apostrophe key to toggle it independently of the grid. Turn it off to draw, move and resize in fractions of a pixel. The setting applies to the next gesture and resets to on when you reload. You can always enter fractional values in the inspector.

Select one or more layers and hold Alt or Option while hovering over another layer to measure the gap in document pixels, and how far their other edges are out of line. Hover over the surrounding frame to check the insets. Release the key to hide the measurements.

With nothing selected, arrows pan the canvas. With a selection, they move layers by one pixel, or eight with Shift. Hold Ctrl or Command to resize instead. Clear the selection to change either distance in Nudge settings. Ctrl or Command with D duplicates, Z undoes and Shift+Z redoes. Outlines hide for a moment while you nudge, undo or redo, so you can see the result.

Drag a square handle to resize a selection. Alt or Option resizes from the center. Hold Shift on a corner to keep the aspect ratio. Multi-selection corners scale the layers together. Drag the round handle to rotate, or hold Shift while rotating for 15° steps.

Hold Alt or Option while dragging the artwork to copy a layer or selection. Release the key before dropping to move the originals instead. Escape cancels the drag. Move or rotate the selected copies, then press Ctrl or Command with D to repeat the offset and rotation. Changing the selection or crossing into a different parent resets the offset.

Select layers and type a digit for opacity. Press `5` for 50%, `0` for 100%, or type two digits within 750 ms for an exact percentage. For example, `05` gives 5% and `00` gives 0%. One undo restores the previous values. The inspector shows **Mixed** when selected layers have different opacities. Enter a percentage there to apply it to all editable selections.

Use the alignment buttons in the inspector or hold Alt or Option and press A, W, D or S for left, top, right or bottom. H and V center the selection horizontally or vertically. One layer aligns to its parent. Multiple layers align to their combined bounds.

Select three or more layers and press Control+Alt+H or Control+Alt+V to make the horizontal or vertical gaps equal. On Mac use Control+Option. The two outside layers stay put. For heavy overlap, the editor spaces the leading edges evenly to preserve layer order. It skips locked layers, hidden layers and children positioned by flex layout.

Select siblings and press Shift+F for a transparent frame or Shift+A for a flex stack. On one plain rectangle, Shift+F turns it into a frame. Ctrl or Command with Alt+G always adds a frame around the selection. Alt+Shift+A removes flex or grid layout and keeps the current positions. Use Show fill in the inspector to add a background.

Turn on **Wrap lines** in Frame layout to move overflowing children to another row or column. Set **Row gap** and **Column gap** separately. **Pack lines** distributes the lines across the available space. Drag an item to reorder it across lines or hold Alt or Option while dragging to place a copy. Pinned children stay out of the flow.

Select a frame and set Direction to Row or Column to arrange its children. Adjust Gap, Padding, Align and Justify, then drag children to reorder. In a row, Align can also line children up on their first or last baseline. Choose Free to restore their saved coordinates. Overflow controls whether children clip, extend past the frame, or scroll. Press **Alt/Option+C** to toggle clipping. On a scrolling frame this shows overflowing children. Undo restores scrolling.

Set **Direction** to **Grid** for rows and columns. Try `repeat(3, minmax(0, 1fr))` in **Grid columns** and `2fr 1fr` in **Grid rows**. Choose **Auto flow** to fill rows or columns in order or to fill holes with a dense layout. Set both gaps and use **Pack columns** and **Pack rows** to distribute spare space. Expand **Implicit tracks** to size extra rows and columns.

Select a child and set **Grid column** or **Grid row** to `auto`, `span 2` or a line range like `1 / -1`. Set sizing to Fill to stretch across the cell. Switching to absolute positioning frees the cell. Returning to flow restores the placement.

Choose Width sizing and Height sizing separately. Hug fits text or a stack to its content. Fill shares available space with other Fill layers along the stack and stretches across it. Relative takes a percentage of the parent. Use Size limits to set optional minimums and maximums. Fixed restores the saved dimension. Dragging a resize handle sets the axes you change to Fixed.

Use **Fit content** in the inspector or double-click a corner handle to fit both directions. Double-click an edge handle to fit only that direction. Text and flex frames switch to Hug. Freeform frames resize once to enclose their visible children. **Fill container** fills both axes inside a parent. Alt/Option-double-click does the same for the directions of the handle. A pinned layer keeps its pins for when you switch back to Fixed. The numbers beside Layout show the rounded size in document pixels, independent of zoom and rotation.

From the keyboard, hold Ctrl or Command, Alt or Option, and Shift. Press **R** to fit content or **F** to fill the container. The command applies to eligible layers in the selection as one undo step.

In **Variables**, choose a property and **Create number variable** to name its current pixel value. Reuse it on another layer from the **Number variable** list. Fixed width and height, padding, flex or grid gaps and corner radii can share a value across pages. In a grid or a wrapping stack, you can bind both gaps separately. Choose **Independent corners** to bind each corner.

The pencil changes every use in one undo step. A variable used for width or height must stay above zero. Editing a local value detaches that property. Deleting a variable keeps the rendered values. A linked size stays fixed even if a parent resize would otherwise stretch it.

For text, use Hug on both axes to follow explicit lines. Choose Fixed width and Hug height to wrap. Text overflow can clip, show a single line with an ellipsis, or clamp to a line count. Double-click to edit all the text, including hidden lines. While you edit, undo goes back one burst of typing or one format at a time. After you leave the text, one undo reverses the whole edit. Typing is saved after a pause of two seconds, at least every ten seconds, and when you leave the page. Text editing stays open when you switch to another window. A text layer without text is removed. If someone deletes the text while you type, a message shows what you typed.

Select a text layer and choose **Create typography token** to save its font, size, emphasis, spacing, alignment, decoration, case and overflow settings. Choose the saved name under **Type token** on another text layer to reuse those settings. Words, fill, position and box dimensions belong to each layer. Text can reflow as the style changes.

Use the pencil to edit the shared style and **Save token** to apply it across pages. Undo restores all affected layers together. Changing a local type setting detaches that layer. **Detach** and deletion keep the last applied style. Copied CSS uses a separate custom property for each supported type declaration with the current value as fallback.

The inspector's typography applies to the whole text layer. While you edit a text, selected characters can have their own weight, italics, lines, color and link. Line height accepts a multiplier, pixels or a percentage. Letter spacing accepts pixels, including bare numbers, or a percentage of font size. Ctrl or Command with B, I or U toggles bold, italic or underline on selected layers. Shift+S or Shift+X with the same key strikes text through. Use Ctrl or Command with Shift and comma or period to change font size.

Each axis of a variable font shows its lowest and highest look beside the slider. If a font you just installed is missing, search for it in the font menu and choose **Reload local fonts**.

Select a child in a row or column and choose Absolute to take it out of the flow. Horizontal and vertical pins control how it follows a resized parent. Choose Flow to return it to its slot.

Drag a layer or selection into a frame or back onto the canvas. The layer you grab determines when the selection changes parents. Loose layers, free-frame children and flow children from another stack join a target stack’s flow at the slot under the pointer in layer order (with Alt or Option copies following the same rule); an absolute child dragged from one stack to another stays absolute at its screen position. To keep the original parents, hold Space after starting the drag. Release Space to resume normal dropping. Escape cancels.

In **Layers**, drag a selected row to move the whole selection (or an unselected row to select and move only that one) into any gap between visible rows across parents and depths. Move horizontally below a frame’s last child to choose whether to stay inside the frame or step out to an ancestor; drop on the middle of a closed or empty frame to open and nest inside it, or drop on **Move to canvas** to lift layers out. Moving between free parents keeps screen positions, while moving into a stack joins its flow at that gap. Rows dropped together keep their list order. **Move to canvas** places a layer just above the frame it left, and rows already on the canvas stay where they are. If a frame and a layer inside it are both selected, dragging either row moves the frame. A rename ends without saving if someone else locks, hides or deletes the layer.

Shift-click two or more siblings in a freeform frame or on the canvas. Press Ctrl or Command with G to group them. Add Shift to ungroup, or press Ctrl or Command with Backspace. Select a group member in Layers to edit it individually.

Use **+** beside **Pages** to add a page. Double-click a page name to rename it (Enter, Escape or leaving the field keeps the typed name). Open **Page actions** on the active page to rename, move or delete it. Choose an icon in the same menu or use **Reset** to restore the default. **Add divider** places a separator below the active page. Drag a page or a divider to move it. Right-click a divider to duplicate or delete it, or tab to its remove button. Click the **Pages** heading to fold the list. Each page remembers which layers were selected.

Switching pages restores the last pan, zoom and selection of that page while the file stays open.

Drag the right edge of the left panel or the lower edge of **Pages** to resize them, or focus an edge and use the arrow keys. Double-click an edge to restore the default size. The sizes stay in this browser.

Use Ctrl or Command with **C**, **X**, **V** or **D** to copy, cut, paste or duplicate selected layers. Right-click a layer on the canvas or in **Layers** for these and other commands, or press Shift+F10. An unselected layer is selected first, and a multiple selection stays selected. On the canvas, **Select layer** in this menu lists every layer under the pointer, and **Select parent** picks the layer around the selected one. An artboard also offers **Set as file thumbnail**. **Create component** works on any single layer. Draftroom puts a frame around a layer that isn't one. Select a different frame to paste inside it. A copy that stays beside its original covers it exactly, and a copied artboard goes to the next free place on its right. Any other copy goes to the middle of the frame or the view. In **Layers**, Shift+click adds a range of rows and Ctrl or Command with a click toggles one. Each paste creates independent layers with fresh IDs.

Use Ctrl or Command with **Shift+V** to paste on top or **Shift+R** to replace. Both commands are also in the right-click menu. Each selected branch gets its own copy. A locked or hidden child blocks the entire replacement. Undo reverses all the copies together.

The clipboard contains Draftroom text data for the whole branch, including hidden and locked children. You can paste into another Draftroom file. If the browser denies clipboard access or the selection changes during a cut, the source stays in place.

Select one editable layer and choose **Copy styles** in the inspector or right-click menu. Select one or more targets and choose **Paste styles**. Use Command+Option+C or V on macOS and Alt+Shift+C or V on Windows and Linux. Ctrl+Alt+V still distributes vertically.

Styles carry fill, stroke, opacity, shadows, blur and blending across layer types. A shape’s border maps to the outline of the letters on a text layer. Text layers also exchange typography and text box borders with each other. Rectangles and frames share corner radius. Pasting preserves content, geometry and layout. Groups, locked layers and hidden branches are skipped.

Paste a sentence, a link or several lines to add a text layer in the middle of the view. Words copied from a web page arrive without its colors and sizes. The new layer has the style of the text you selected last.

To import HTML, paste a snippet on the canvas or choose an HTML file with Open. Both add editable layers to the current document. Use inline CSS for typography, solid colors, individual border sides, masks, basic clip shapes and flex or grid layout. HTML import reads inline `-webkit-text-stroke`, `paint-order` (strokes without `paint-order` import above the fill) and `-webkit-text-fill-color`, including inherited outlines and transparent text. Draftroom HTML downloads include a `data-draftroom-kind` attribute to distinguish unfilled shapes from frames and keep text box borders separate from letter outlines. Use the JSON download to keep hidden paint settings.

To copy part of a web page, build the browser extension with `pnpm --filter @draftroom/extension build`, open `chrome://extensions`, turn on developer mode and load `apps/extension/dist/unpacked`. Press Alt+Shift+D or the toolbar button, click an element and paste it in Draftroom. The arrow keys change the element, and Escape cancels. You can also copy the visible area or the full page.

Draftroom does not copy what is inside fields and editors, but the copy can show how long it is. If the page shows your text anywhere else, such as in a preview, a greeting, a chat or a list, it may be copied. The extension looks for whole values of three or more letters, or two in Chinese, Japanese and Korean, and for words and numbers of four or more signs, and hides those it finds. Check a copy of a private page before you share it.

A copy holds up to 5,000 elements and texts, and a message says what is missing. One import adds up to 10,000 layers, if the browser has room to save them. The extension can read a page only after you start it there, and it sends nothing to a server.

Paste SVG markup, drop an SVG file or choose it with **Open**. The drawing appears as a group at the pointer or in the center of the canvas. Select a path in **Layers** and press Enter to edit its points, including the edges of cutouts. You can insert SVG and bitmap files together and undo the entire batch in one step.

Select a whole SVG to give it a fill, border, outline, corners and shadows. These styles show while the SVG holds only paths. Add another kind of layer and they hide. They come back when only paths are left.

The importer accepts paths, rectangles, circles, ellipses, lines, polygons and polylines with solid colors or supported local linear and radial gradients. It can reopen groups with rectangular and rounded rectangular clips. It converts arcs to cubic curves and approximates stroke widths under uneven scaling. Convert text to paths before importing. Filters, masks, external resources and embedded HTML are unsupported. A rejected file leaves the document unchanged.

Drop a PNG, JPEG or WebP onto the canvas, paste an image or press Ctrl/Command+Shift+K to choose files. Each image starts at the size it has on your screen, so a screenshot from a 2x display arrives at half its pixel size. If some of the pictures cannot be read, Draftroom places the others and names the ones it left out. To use an existing layer, set **Fill type** to **Image**. **Replace** keeps the layer size and fit mode.

**Cover** fills the layer and trims overflow. **Contain** shows the whole image. **Fill** stretches it to the layer bounds. Hold Ctrl or Command while dragging a resize handle to crop. **Reset crop** fits the original image into the current bounds. Draftroom embeds the image in your document. If large files exceed browser storage, use **Download a copy** before leaving.

Select a frame or rectangle and use **Radius** for all corners. Turn on **Independent corners** to edit them in their canvas positions. Turn it off to apply the top left value everywhere. **Pill corners** sets 9999 px and the browser limits the curves to fit the box. Undo restores the previous radii.

Select a frame or shape to change its border width, color, opacity and style. Choose **Independent borders** and select Top, Right, Bottom or Left to edit one edge. A width of zero hides that side. Click **Independent borders** again to apply the selected side to all four edges. The eye hides or shows the entire border. The eyedropper targets the selected edge. Paint swaps and pasting a shape’s stroke onto text use the top edge. **Text stroke** outlines the letters, lets you paint the stroke above or below the fill, and leaves an imported box border alone.

In **Underline**, set thickness, offset, color, opacity and line style. Hide or remove the underline or its custom color separately.

Select several layers or a container with children to see **Selection colors**. Edit any color or opacity across every matching use in one undo step, or click a count to select the layers using that color. Outlines hide for a moment after each change. Color fields also take pasted CSS such as `background: blue;`.

**Other styles** lists extra safe CSS declarations such as `mask-image`, `clip-path`, and `text-shadow`, sorted by name. Margins, flex sizing, `order`, `z-index` and size limits from pasted HTML or an agent are here too, and the canvas follows them. Uncheck a row to switch a declaration off without removing it, or remove it cleanly. Masks accept CSS gradients and embedded raster images; remote URLs are refused.

**Border placement** applies to the whole layer. Inside uses the full stroke width for layout. Center reserves half, rounded down to a whole pixel. Outside keeps the full area available for content. Image exports include the selected layer’s outer stroke. CSS uses an `::after` rule for Center and Outside and requires visible overflow on the layer. Use HTML or React export to keep a frame’s content clipping and scrolling separate from the outer stroke.

Use **Add fill** beside Fill or Color to place a translucent black paint above the current stack. The first row paints on top. Select a row to change its color, gradient, image or opacity. Drag its handle or use the arrows to reorder it. The eye hides it and the minus button removes it. Color tokens stay on the original fill as you reorder. Document downloads keep hidden paints. HTML exports include visible paints only.

**Fill %** changes the fill without fading children or borders. For gradients it scales each stop’s opacity. Set the border or text stroke opacity separately. Swapping solid paints exchanges their opacity values too.

Every color has a button with four circles: fills, borders and single sides, outlines, shadows, text strokes, underlines, gradient stops, shader colors, parts of a text, the page, Selection colors and the color picker. Click it to search the color tokens and link one. **Create color token** saves the current color as a token and links it in one undo step.

A linked color shows the name of its token. The pencil edits the token on all pages. **Detach**, Backspace or picking another color removes the link and keeps the color. Opacity stays separate. Deleting a token keeps every color as it is, also in other modes. The control works with the keyboard alone.

**Copy styles** keeps the links inside a document. In another document a link stays only if the same token shows the same color there. Copied code and HTML use `var(--color-<id>, <color>)`, so they work before you define the variable. MCP tools read and set the same links.

The left panel has three tabs: **Design** for pages and layers, **Components** and **Theme**. Switch with Alt or Option and 1, 2 or 3. In small windows, open the tabs from **Left panel** in the zoom menu.

The **Components** tab lists every component in the file. Click a row, or press Enter, to add an instance in the middle of the visible canvas. Drag a row to place it in a frame or stack. Escape cancels the drag. Press Shift+Enter, or choose **Add to selected frame** from the row’s menu, to add it to the selected frame. F2 renames a component. **Delete** keeps the main frame and its instances as ordinary layers.

An instance can have its own size, and so can the layers inside it. Drag a handle, type a size or choose a sizing mode. The content follows its pins, as in a normal frame. **Reset size** returns to the main component's size.

A component can have slots, frames that each instance fills with its own layers. Right-click a frame inside the main component and choose **Use as slot**. The first slot is called `children`, and you can rename a slot in the inspector. Drag, draw or paste layers into the slot of an instance. Changes to the main component leave them alone. An untouched slot shows the main component's own content. Delete everything in a slot to keep it empty, or choose **Reset slots** to get the main content back. If a slot goes away, its layers move beside the instance and keep their place. Exported components take `children` and named slots as props.

The **Theme** tab lists all tokens of the file in foldable groups. Use the magnifier to search and **+** to add a token. An empty tab offers a starter theme with 84 tokens. Its mono font is Paper Mono, which comes with Draftroom. Click a row, or press Enter, to edit the token in a window beside it. Closing the window saves, also with Escape, and undo reverts the change. If a value is not valid, the window stays open and offers **Discard changes**.

Select several rows with Shift, or with Command or Control. Right-click them to cut, copy, paste, paste over, duplicate, move or delete. Copied tokens are CSS variables with a comment that keeps names, links, modes and type styles. If you edit the CSS lines, your edits win. Variables in a `:root` or `@theme` block paste as tokens too. **Paste over** changes the values of the selected tokens and reports what it skipped. Colors with transparency are refused. Viewers can browse and copy tokens.

At the bottom of the **Theme** tab, use **+** beside **Theme** on an empty selection to create a document mode. On a frame the same action assigns the new mode to that frame. Choose **Inherit** to follow the nearest enclosing frame or the document. Choose **Base** to use the original token values even inside a themed frame.

With a mode active, the pencil beside a linked color, number or type style edits its value for that mode across pages. **Reset to Base** removes that override. Names and token deletion apply across modes. Use the pencil beside **Theme** to rename or delete the active mode. Deleting a mode returns its frames to inheritance.

### Exchange design tokens

Use a slash in a name such as `Ocean / Deep` to group tokens. To link two tokens of the same kind, edit one in the **Theme** tab and choose the source under **Alias of**. Saving replaces the token’s values in every mode. Choose **Independent** to keep a copy of those values. Deleting the source also leaves a copy.

With a frame selected or nothing selected, use **Export tokens JSON** beside **Theme**. **Import tokens JSON** merges definitions in one undo step. An empty library adopts the imported document mode. Existing libraries keep their current mode. An identical import makes no changes. Conflicting names or IDs, broken references and unsupported token values cancel the import. **Copy theme** and **Paste theme** move a theme between files and are also in the canvas, page and main menus.

Draftroom supports a subset of the [Design Tokens Format 2025.10](https://www.designtokens.org/TR/2025.10/format/). It reads opaque sRGB colors, nonnegative pixel dimensions, typography with supported font families and numeric weights, and whole-token aliases. It rounds imported color channels to eight bits. The `org.draftroom` extension stores names, IDs, order, mode overrides and exact type settings. Keep it for round trips. Descriptions and third-party extensions do not transfer.

**Download theme CSS** saves all token values. Use the stylesheet with copied layer CSS. The document default applies at `:root`. Paste the displayed `data-theme` attribute on any container to change its subtree. Use `data-theme="base"` to reset it. Renaming keeps the attribute stable.

Press S to open the shader gallery with 30 shaders and image filters. Search or use the arrow keys, then press Enter to place one. The panel offers presets, sliders and colors. A color can follow a color token. The dropper takes all colors from a picture or shader, or one color from anything else on the canvas. If you remove a shader's picture, it stays empty.

In **Layer effects**, choose a blend mode and set opacity for the entire layer. **Blur** softens the layer, including its children and shadows. **Backdrop blur** softens what shows through a translucent fill. Use pixel values for both. HTML import accepts one `blur()` each on `filter` and `backdrop-filter`. Unsupported chains trigger an omission notice. Export a common parent to include the artwork behind the layer.

Use **Shadows** to add drop or inner shadows to a shape, frame or text box. The first shadow sits on top within its type. Drag the handle or use the arrows to reorder shadows, and use the eye to hide one without losing its settings. X, Y and Spread accept negative values. Blur starts at zero. Inline HTML supports `box-shadow` with pixel lengths and sRGB colors. JSON keeps hidden entries. To include an outer shadow in a raster download, export a parent frame with room around the layer.

Choose **Fill type** to switch between Solid, Image, Linear, Radial and Conic. Set the angle or center, edit each stop’s position and opacity as percentages, or reverse the colors. The plus button splits the widest interval. Select Solid to keep the first color. Use **Show fill** to hide a gradient without losing its settings. Text uses the same controls.

Choose how colors mix between stops: sRGB, OKLAB or OKLCH. A midpoint sets where two stops meet halfway. A radial gradient has a width and a height, and **Distribute colors** spaces the stops evenly. SVG and PDF exports spell OKLAB and OKLCH mixes out in extra stops.

Press **G** on a selected gradient or choose **Edit on canvas**. Drag a color stop along the line or ring. The square moves the center of a radial or conic gradient. The outlined circle turns a linear or conic gradient. Shift constrains angles to 15° steps. Hold Ctrl or Command to bypass snapping. Escape cancels a drag or leaves gradient editing.

For HTML from other editors, import reads several backgrounds, and gradients with percentage stops and degree angles. Unsupported CSS such as pixel stop positions triggers an omission notice. Use JSON to preserve hidden gradients. Swap fill and stroke skips gradients. Sampling a solid fill replaces the gradient. Hold Shift when clicking or pressing Enter with the eyedropper to add the color to the end of the gradient instead. It stays open for more colors, spaces all stops evenly and turns a solid fill into a linear gradient. Undo removes the added colors in one step.

Click a color swatch to open the color picker. It edits sRGB and Display P3 colors in an area, with sliders, or as hex, RGB, HSL or OKLCH values. The canvas follows a drag, which is one undo step. **Previous** restores the color and its token link. The same picker edits text, page, selection, token and shader colors. Selected characters of a text can have their own color and opacity.

Press **I** to sample a canvas color into the selected fills. With nothing selected, it copies the sRGB hex value. Use the eyedropper beside a border or text stroke to target that paint. Move the pointer or use the arrow keys. Click or press Enter to pick, or press Escape to cancel. The pixel grid hides while you sample.

Press Shift+X or click Swap fill and stroke to exchange solid colors and visibility across the selection. Undo restores the selection’s paints in one step. Use the eye buttons to hide a paint and keep its settings. Turning a fill into a stroke reuses its previous positive width or starts at one pixel.

Select a single editable layer and scroll to **Export** in the inspector. Choose PNG, WebP or AVIF for transparency, or JPEG for a white background. Choose 1×, 2× or 3×, or enter a width or height in pixels. The other dimension follows the aspect ratio of the rotated artwork. Export starts at 2× and ignores canvas zoom. AVIF uses a local WebAssembly encoder that loads on demand. With several frames selected, choose **PDF** and then **Combined PDF** for one file in canvas order, or **Separate PDFs**.

Press Ctrl/Command+Shift+E to repeat the last download of each selected layer, or to open **Export** when a layer has none yet. This browser remembers the settings, not the document. Ctrl/Command+Alt/Option+R starts a video of an animated layer. With text selected it aligns the text right.

Use **Add export** to save a list of exports with a layer. Each row has a format, a size and an optional file suffix. **Export** or Shift+Command+E writes every row of the selected layers. The desktop app asks once for a folder and never replaces a file that is already there.

Choose **SVG** to export a shape, group or artboard. Draftroom writes native paths, linear and radial gradients, solid strokes and rectangular clips for supported vector artwork. Reopening the SVG creates editable paths. A shape’s fill and stroke can become separate paths. Keep the Draftroom file to preserve the original layer types and layout. An SVG that you copy from Draftroom and paste back keeps its layers and styles. If a style cannot come back, the message names it.

For text, bitmap fills, stacked paints, conic gradients and CSS effects, Draftroom embeds the selection as HTML in the SVG. These files need a viewer that supports `foreignObject` and cannot be reopened as editable vectors.

Select one layer and expand **Inspect CSS** to see its rule change while you edit or drag it. Use **Copy** beside the heading or right-click the selection and choose **Copy as**, then **Copy as CSS**. To save the rule, choose **CSS** under **Export** on an editable layer. Locked layers still allow inspection and copying. If clipboard access fails, select the rule and press Ctrl/Command+C.

Apply the class from the rule to your own markup. A top-level layer starts in normal page flow. Children keep their positioning and sizing within the parent, so copy the parent rule too. Rules use your project's fonts. Rename duplicate classes when combining layers with similar names.

Right-click a layer and open **Copy as**, or use **Copy as** in the inspector. **PNG** or Ctrl/Command+Shift+C copies an image at the last export size, and puts several selected layers in one image. **React** or Alt/Option+R copies JSX with inline styles. **Tailwind** or Alt/Option+T copies JSX with static utility classes. Both snippets use fonts from your project. If the browser denies clipboard access, use the download button.

Choose **Copy as → Clone tag** to reuse a layer on any page of the same file. Paste the tag on the canvas, include it in an HTML file, or pass it to MCP `write_html`. For example, this snippet uses the starter poster’s title twice.

```html
<section style="display:flex;flex-direction:column;gap:16px">
  <x-paper-clone node-id="FORMA" layer-name="First"></x-paper-clone>
  <x-paper-clone node-id="FORMA" layer-name="Second"></x-paper-clone>
</section>
```

Use an empty element with a closing tag. Draftroom looks up the original at paste time and gives each copy and its descendants fresh IDs. Later edits are independent. A missing ID or content inside a clone tag cancels the import. Undo removes the entire paste in one step.

Choose **React TSX** for inline styles or **Tailwind TSX** for Tailwind CSS 4. Both download a default function component with embedded Inter fonts. Use React’s automatic JSX runtime. For Tailwind, save the file in a directory your project scans for classes. The top bar’s **Download** saves the editable Draftroom document.

To export a web page, select one editable layer and choose Export HTML in the inspector. Open the downloaded file in a browser. It includes visible descendants, inline CSS and embedded Inter fonts when needed. The selected root keeps its current size.

Exports include only the installed fonts and characters they use. HTML and SVG leave out fonts that are damaged, whose license forbids embedding or cannot be read, or that are over 4 MB, and the export message names them. A PDF can use installed fonts of any size.

**Download** saves all pages, their order and the active page in a version 2 file. Older files open as a single page named Canvas. Reopening a file resets the view.

### Comments

Press **C** or pick the **Comment** tool, then click the canvas or a layer to leave a pinned comment thread. Open **Comments** in the top bar to browse, search, filter, sort, or resolve threads across pages.

Each thread card and each row in the **Comments** panel has a **Comment thread actions** menu (`⋯`) with **Mark as unread**, **Copy link**, and **Delete comment**, and each panel row also has its own resolve button. **Mark as unread** marks the thread unread for you only (updating its pin ring, panel row dot, and toolbar unread count) and persists across reloads until you open the thread again; marking from an open card leaves the card open without marking it read again. **Copy link** copies a secret-free link (`#...&page=...&comment=...`) that opens the file, switches to the thread’s page, centers its pin, and opens the card (or opens the page with a notice if the thread was deleted). **Delete comment** asks for confirmation and permanently removes the whole thread for everyone outside design undo history; only the author of the thread’s first message or a room admin can delete a thread. People who share one room token count as the same author, so they can delete a thread only until someone replies to it.

If someone deletes a thread while you are writing a reply, a notice gives your text back to copy.

Rooms keep working when the app and the server are different versions. If the server is older and cannot read a change, the app says which kind of change it cannot share. A comment change is refused, and design edits stay in this browser until the server is updated.

### Personal files

Choose **My files** in the main menu, or press **Ctrl/Command + Shift + D**. Search across folders, or select files using the checkboxes to duplicate or move them. Choose **Move** and then **New destination** to create a folder for the selection. On a card with several artboards, use the menu beside the page count to select its cover.

Right-click a file, or use its menu, to open, rename, duplicate, move or archive it or to copy its link. Switch between cards and a list with the created and edited times. Commands on a selection change only the files you can see. A shared room does not offer commands that change files in this browser. Folders have a menu too. Drag files or folders onto a folder or onto the path above the list to move them. **Recents** lists files by last use.

In the desktop app, each file has its own place on disk. A new file or a copy asks where to save it. If other files in a tab are not saved yet, the tab stays open and tells you. Every file in a tab, with its place on disk, unsaved edits and comments, comes back after a reload, a crash or a restart, also while the tab is in a shared room.

New documents and imported Draftroom JSON files keep the previous design in this browser. Undo and redo can cross those changes during the same session. Opening a different file from the dashboard starts a fresh history. Copies have independent content and cover settings. Folders and covers stay in this browser when you download a design.

All files share the browser’s local storage limit. Keep JSON backups, especially before clearing site data. You can edit different files in several tabs, and each tab saves its own. If the same file changes in two tabs, storage fills up or autosave pauses, choose **Download a copy** before leaving. You can reopen that file in a browser with available storage. Unreadable local data stays untouched.

When you leave a room you joined, its content becomes a new file in **My files**. A file you shared yourself stays the same file, unless you changed or archived it in the meantime.

## Connect a browser agent with WebMCP

In a browser with WebMCP, open **MCP** in the top bar. Choose **WebMCP** if both connection types appear. **Enable WebMCP** lets browser agents read all layers (including hidden ones) and design tokens in this file. To grant edits, check **Allow edits to this file** before clicking **Enable WebMCP edits**. Each edit uses the same undo history as the editor.

**Disconnect WebMCP**, switching files or reloading the tab revokes access. Browser sessions do not share local MCP tokens, personal file management or installed fonts. Use HTML for `write_html`. JSX input requires the local server, so `write_jsx` is not offered here.

## Connect a local tab with MCP

Run `pnpm dev` on localhost. Click **MCP** in the top bar, then **Enable MCP** and **Copy token**. Configure your local MCP client for Streamable HTTP at the URL shown in the panel. Send `Authorization: Bearer <token>` with each request. Keep the token private. Anyone with it on this machine can read every layer in files you open in that tab, including hidden layers. **Disconnect MCP**, reloading or closing the tab revokes access.

### Manage personal files through MCP

For file organization, disconnect any existing client. Check **Manage personal files**, choose **Enable file management**, then copy the new token. The orange **MCP · Files** badge stays visible while the connection is active. This token lets the client see names and IDs and organize all files and folders in this browser, including archived items. It has no layer, export, page, or font tools. Canvas tokens cannot list or organize the library. File access continues across file switches until you disconnect, reload or close the tab.

Call `list_files` or `list_resources` to get `currentFileId`, `files`, `folders`, and unified `resources`. Each change returns a stable `fileId` or `folderId` (or `resourceId`). Use the returned IDs in subsequent calls.

| Action             | Files                                                | Folders                                                  | Unified resources                                                    |
| ------------------ | ---------------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------- |
| List               | `list_files`                                         | `list_files`                                             | `list_resources` with optional `folderId`, `kind`, `includeArchived` |
| Create             | `create_file` with `name` and optional `folderId`    | `create_folder` with `name` and optional `parentId`      | —                                                                    |
| Rename             | `rename_file` with `fileId` and `name`               | `rename_folder` with `folderId` and `name`               | `rename_resource` with `resourceId`, `name` and optional `kind`      |
| Move               | `move_file` with `fileId` and destination `folderId` | `move_folder` with `folderId` and destination `parentId` | `move_resources` with `resourceIds` and `parentId` (or `folderId`)   |
| Archive or restore | `archive_file` or `restore_file` with `fileId`       | `archive_folder` or `restore_folder` with `folderId`     | `archive_resources` or `unarchive_resources` with `resourceIds`      |
| Open               | `open_file` with `fileId`                            | —                                                        | `open_file` with `fileId`                                            |

Use `null` for the root destination. New designs are blank and stay closed. Close the dashboard before sending changes. The current file and its parent folders cannot be archived. Archiving a folder hides its contents. Pass `{"includeArchived":true}` to list them. Check `archivedDirectly` to distinguish individual archives from inherited ones. Restore parents first, then individually archived children. You can also use **Archived items** in **My files**.

### Inspect the open design

Use `get_basic_info` to list pages. Pass a `pageId` to read another page’s artboards and fonts without switching. Draftroom measures inactive pages offscreen. A layer can have `measured: true` even when `rendered: false` indicates it is absent from the active canvas. Use `get_selection` for the current view.

Use `find_nodes` with a `name`, `textValue` or an array of `filters` containing `styleName`, `styleValue` or both. All conditions must match. Searches ignore case and match the whole value unless you use `*` as a wildcard. For example, `{"name":"Fare*","filters":[{"styleName":"color","styleValue":"#ff6600"}]}` finds matching layers by name and saved color across all pages. Supply `pageId` for one page or `nodeId` for a layer and its descendants. A node takes precedence over a page.

Pass a nonempty `nodeIds` array from one or more pages to `get_node_info`, `get_children`, `get_tree_summary` or `get_computed_styles`. Use a page’s `rootNodeId` to start at the canvas. Results follow request order and list missing IDs in `notFound`. If all IDs are missing, the request fails. Compare `savedGeometry` with `geometry` in `get_node_info` to see how layout affected a layer. For the three tree tools below, check `truncated` before assuming a result is complete. Each limit applies across all requested roots in one call. If the reply is too large, narrow the request to one branch or use `find_nodes` to locate a layer by name.

| Tool               | Maximum input IDs | Output per call                                                                                                                                                                              |
| ------------------ | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_node_info`    | 100               | Up to 500 descendants with saved properties. Use `childIds` for the IDs included under each parent and `textContent` for full text.                                                          |
| `get_children`     | 50                | Up to 500 direct children. Compare the length of each returned list with its parent’s `childCount`.                                                                                          |
| `get_tree_summary` | 20                | Up to 1,000 nodes including roots. The indented text in `summaries` previews 60 characters per text layer. Set `depth` to zero for roots only. A depth limit alone does not set `truncated`. |

### Check a font family

Call `get_font_family_info` with `{"family":"Inter"}` or batch lookup `{"familyNames":["Inter","Playfair Display"]}`. Draftroom returns the declared normal and italic web faces and their CSS weight range, `100 900` (or per-family `fontsPerFamily` and `errors` maps in batch mode). Generic families such as `system-ui` have no fixed list of faces. A `missing` result with `localFontsChecked: false` leaves installed fonts unknown.

In browsers with local font access, enable **Allow local font lookup** in the connected MCP panel to include installed families. This gives anyone with the token access to matching font names and styles for that connection. Draftroom keeps a snapshot in memory. Uncheck the option or disconnect to clear it. Lookup requests never trigger a browser permission prompt or read font files. Local weights are estimates from style names. Unrecognized styles return `null` for weight. Finding a local font does not add it to the editor’s font picker.

### Read design tokens

Call `get_tokens` without arguments to read `colorTokens`, `themeTokens`, `numberVariables` and `typographyTokens` across the file, including unused tokens. Each definition includes its Base `value` and any per-mode `overrides`.

`get_tokens`, `get_basic_info` and `get_node_info` return `document.themeModes` with the available IDs and names. `document.themeMode` gives the file default. The ID is `null` for Base.

In `get_node_info`, each layer’s `effectiveModeId` includes overrides inherited from its parents. A frame with `themeMode: null` explicitly uses Base. A frame with no `themeMode` inherits its parent or document mode.

Look up a property in `bindings` to see the token’s `kind`, `id`, `name`, immediate `alias` target ID and resolved `value`. The alias is `null` for a direct value. Use `bindings.fill` for color, `bindings.typography` for the full text style and keys such as `bindings.radius` or `bindings.gap` for numeric variables. Literal properties have no entry. The binding ID stays the same when a mode changes its value.

### Export artwork through MCP

Pass a single `nodeId` from any page to `get_screenshot` for a PNG, `get_fill_image` for a layer's original full-resolution embedded image fill, `get_jsx` / `get_jsx_component` for editing-oriented React markup with internal IDs, or `export_jsx` / `export_jsx_component` for clean codebase-ready React/Tailwind markup without internal editor attributes. Set `styles` to `"tailwind"` for utility classes or omit it for inline styles. Screenshots accept a positive `scale` and an optional `region` with `x`, `y`, `width` and `height` in the image’s unscaled coordinates. The local MCP server is available only during development.

Call `export` with `nodeId` or `nodeIds` (up to 20) and `format` (`png`, `jpg`, `jpeg`, `webp`, `avif`, `svg`, `pdf`, `mp4`, or `webm`) to receive rendered binary or vector data directly in the MCP reply without writing to disk. Total output size is bounded (24 MiB). WebM needs a browser that can encode it. With editing allowed, `switch_page` shows another page in the open tab, without an undo step.

To use the export rows saved on a layer in the inspector or with `set_exports`, pass `"savedExports": true` instead of a `format`. Each row keeps its own format, size, suffix and options. Leave out `nodeId` and `nodeIds` to export every visible layer in the file that has saved rows. The call fails with `NoSavedExports` if a requested layer, or the whole file, has none. Cancelling an `export` call or closing the client stops the work in the tab.

Call `export_combined_pdf` to export the selected artboards, or supply `nodeIds` from one or more pages. Use visible top-level frames. The default order follows document pages, then the top edge and left edge of each artboard. To put the cover first regardless of its canvas position, pass `{"nodeIds":["cover","detail"],"order":"request","scale":2}` with your own IDs.

The first MCP content block embeds an `application/pdf` resource. Decode `resource.blob` from base64 to save the PDF. The structured result lists each page’s `nodeId`, `pageId`, name, width and height in CSS pixels. Each PDF page contains a lossless raster of the artwork, including the lettering. One CSS pixel occupies 0.75 PDF points. Use `scale` 1 (default), 2 or 3 to increase image resolution while keeping the physical size fixed.

A single request accepts up to 100 different artboards and 33,554,432 rendered pixels in total. The existing per-image limits also apply. If an artboard is missing, hidden or too large, the whole request fails. Try fewer artboards or a lower scale for large files.

### Edit the current file

The connection starts read-only. To grant edit access, disconnect, check **Allow edits to this file**, choose **Enable editing** and copy the new token. The orange **MCP · Edit** indicator stays visible while editing is active. Anyone with this token can read all layers in this file, including hidden ones, edit pages and change or delete editable layers and design tokens. Opening another file, creating a document or crossing a file boundary in undo or redo disconnects the client. Importing HTML adds layers to the current file.

An orange **MCP** badge appears beside each artboard title after a client changes that artboard or its contents. Narrow titles show a dot. Call `finish_working_on_nodes` with an artboard or child ID to clear its badge. Omit `nodeIds` to clear all badges across pages. Disconnecting also clears them. Badges stay out of saved files, exports and undo history.

Each batch that changes the file takes one undo step. Invalid updates reject the whole batch. Finish any active input or gesture before editing. A lost reply or `OutcomeUnknown` means the edit may have landed. Inspect the file before sending another request.

| Tool                      | Input                                                                                                                                     |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `create_tokens`           | `tokens` with a `kind`, `name` and Base `value` for each new token.                                                                       |
| `set_tokens`              | `updates` with `kind`, `id` and a new `name`, `value` or both. Use `delete: true` alone with `kind` and `id` to remove a token.           |
| `create_page`             | Optional `name` and `icon`. Returns the `pageId` of a new page after the current one.                                                     |
| `update_pages`            | `updates` with a `pageId` and a new `name`, `icon` or both. Use `null` to reset the icon.                                                 |
| `arrange_pages`           | Complete `order` of page and divider IDs. Insert `{"type":"divider"}` for each new separator. Omit dividers listed in `removeDividerIds`. |
| `create_artboard`         | `name` and `styles` with positive width and height. Supply `pageId` to target another page                                                |
| `write_html`              | `targetNodeId`, `html` and `mode` of `insert-children` or `replace`. Optional `format` of `html` (default) or `jsx`, and optional `slot`  |
| `write_jsx`               | `targetNodeId`, `jsx` and `mode` of `insert-children` or `replace`. Supports component instances and optional named `slot` targets        |
| `duplicate_nodes`         | `nodeIds` to deep-clone and optional `parentId`. Use a frame on any page or a page's `rootNodeId`. `null` means the canvas of their page  |
| `rename_nodes`            | `updates` with `nodeId` and `name`                                                                                                        |
| `set_text_content`        | `updates` with `nodeId` and `html`. Use escaped text and optional `<br>` breaks                                                           |
| `update_styles`           | `updates` with `nodeIds` and `styles`                                                                                                     |
| `set_exports`             | `updates` with `nodeIds` and the complete `exports` list for each. An empty list removes the saved exports.                               |
| `move_nodes`              | `moves` with `nodeId` and either `before`, `after` or `parentId` with an optional zero-based `index`. A null parent moves to the canvas   |
| `delete_nodes`            | `nodeIds` identifying branches to remove                                                                                                  |
| `finish_working_on_nodes` | Optional `nodeIds` with 1 to 100 artboard or descendant IDs. Unknown IDs have no effect.                                                  |

Both token tools return the resulting `colorTokens`, `themeTokens`, `numberVariables` and `typographyTokens` lists. A list without tokens is empty. Names must be unique within a kind, ignoring case. New tokens start unbound. Use `color` with a six-digit hex color such as `#3e6953`, `number` with a nonnegative pixel value or `typography` with the full `{ fontSize, typography }` value shown by `get_tokens`. The `themeTokens` list holds the typed kinds `opacity`, `radius`, `spacing`, `container`, `breakpoint`, `fontFamily`, `fontWeight`, `fontSize`, `lineHeight` and `letterSpacing`.

Update each token once per batch. A value changes Base unless you supply a `modeId`. Rename an alias without changing its target. To change its value, edit the source token. Deleting a token keeps each layer’s current appearance. An edit that would modify a hidden or locked layer on any page rejects the entire batch.

For static JSX, pass `format: "jsx"` and put one element or fragment in `html`. Use inline styles and the same HTML tags the importer accepts. For example, this inserts an editable row under an existing frame.

```json
{
  "targetNodeId": "parcel",
  "mode": "insert-children",
  "format": "jsx",
  "html": "<section style={{display:'flex',gap:12,padding:16}}><p layer-name='Stop'>North Pier</p><p>{9}</p></section>"
}
```

The local MCP server parses JSX without running it. String and number literals work in style objects, attributes and text. Components, event handlers, spreads, variables, function calls and class-based styling are unsupported. A rejected branch leaves the current document intact. To replace a branch, pass its ID and `mode: "replace"`. The new layers receive fresh IDs and take the old branch’s position among its siblings.

Page tools preserve the active view and return the resulting page list. Use the IDs from `get_basic_info`. Each page and retained divider must appear exactly once. If someone changed the list, read it again before retrying. Dividers have no canvas. A padlock icon is decorative and does not restrict editing.

Layer tools resolve IDs throughout the file. A batch can change several pages without switching views. Moving a selected layer off the active page clears it from the selection.

Moves run in order. Use another page’s `rootNodeId` as the parent to move a branch to that canvas. Use `null` for the layer’s own canvas. The alias `"root"` also works unless a real layer has that ID. An index outside the available range puts the layer first or last. The reply includes each resolved move and the final child order of each affected parent in `affectedParents`.

Set width, height, left, top, border radius and font size with numbers or pixel strings. For corners, use one to four pixel values in `borderRadius` or individual properties such as `borderTopLeftRadius`. Mixing the shorthand with a corner property rejects the update. Colors use six-digit hex. Use `color` for text and `backgroundColor` for shapes and frames. Opacity ranges from 0 to 1. Weight accepts integers from 1 to 1000, normal or bold. Style keys accept camelCase and kebab-case. The reply lists changed nodes with parent-relative geometry and removed IDs. If the editor cannot measure every changed layer, the reply reports `measured: false` and falls back to stored geometry for those layers. The edit still succeeded. Read the layer again to refresh its dimensions.

## Self-host the collaboration server

Draftroom includes a self-hosted multiplayer server (`apps/server`) backed by SQLite and WebSockets for sharing, team roles (`Admin`, `Editor`, `Viewer`), and one-time email invitations.

### Start locally

```sh
pnpm --filter @draftroom/server start
```

By default the server listens on `http://127.0.0.1:4176` (`ws://127.0.0.1:4176/ws`) and stores rooms, teams, members, hashed credentials, and invitations in `./draftroom-collab.sqlite`.

### Server admin credential

Creating a new shared room (`POST /api/rooms`) requires either a server admin credential or an existing team Admin's session token.

- On the first start against an empty database (when `ADMIN_TOKEN` is unset), the server generates a 256-bit random admin credential, stores only its SHA-256 hash in SQLite, and writes the raw token to `<DB_PATH>.admin-token` (default `./draftroom-collab.sqlite.admin-token`) with file mode `0600`.
- The raw credential is never printed to logs. Paste the contents of that file into the Share dialog's **Server admin credential** field when creating your first team room.
- For local-only development on loopback, you can optionally set `ALLOW_LOOPBACK_CREATE=1` to allow room creation from loopback without pasting the admin token.

### Environment variables

| Variable                | Default                        | Description                                                                                                       |
| ----------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `HOST`                  | `127.0.0.1`                    | Interface to bind (`127.0.0.1` is recommended when running behind a local reverse proxy).                         |
| `PORT`                  | `4176`                         | TCP port for HTTP and WebSocket traffic (`/ws` and `/collab`).                                                    |
| `DB_PATH`               | `./draftroom-collab.sqlite`    | Path to the SQLite database file.                                                                                 |
| `PUBLIC_URL`            | Bound listen URL               | Public external `https://` (or `http://` for loopback) URL embedded in share and invitation links.                |
| `ALLOWED_ORIGINS`       | Loopback origins only          | Comma-separated list of allowed browser origins for CORS, WebSocket upgrades, and invitation links.               |
| `TRUST_PROXY`           | `0` (disabled)                 | Set to `1` only behind a trusted reverse proxy so failure rate limiting reads the last `X-Forwarded-For` address. |
| `ADMIN_TOKEN`           | Auto-generated                 | Pre-configured server admin credential (hashed into SQLite; skips writing `<DB_PATH>.admin-token`).               |
| `ADMIN_TOKEN_PATH`      | `<DB_PATH>.admin-token`        | Custom `0600` file path for the first-start generated admin credential.                                           |
| `ALLOW_LOOPBACK_CREATE` | `0` (disabled)                 | Set to `1` to allow unauthenticated `POST /api/rooms` strictly from loopback clients when bound to loopback.      |
| `MAIL_SINK_DIR`         | `<dirname(DB_PATH)>/mail-sink` | Directory where the default local file mail sink writes outgoing invitation JSON files (`0600`).                  |

### Running behind an HTTPS reverse proxy

The Draftroom editor refuses to send credentials or open WebSocket connections over plain `http://` or `ws://` for any non-loopback host. For remote deployments, terminate TLS at a reverse proxy (such as Caddy or Nginx) in front of the collaboration server:

1. Bind Draftroom's server to loopback (`HOST=127.0.0.1 PORT=4176`) and proxy HTTPS requests and WebSocket upgrades (`Upgrade` / `Connection` headers on `/ws`) from your reverse proxy to `http://127.0.0.1:4176`.
2. Set `PUBLIC_URL=https://collab.example.com` so invitation and share links point to `wss://collab.example.com/ws` instead of the internal bind address. Invitations are refused if the server still points at a wildcard bind address (`0.0.0.0` / `::`) or a loopback address for a non-loopback editor origin.
3. Set `ALLOWED_ORIGINS=https://design.example.com` to the exact origin(s) serving the Draftroom editor.
4. Set `TRUST_PROXY=1` only when one reverse proxy sits in front of the server and adds the client address to `X-Forwarded-For` (Caddy does this by default; Nginx needs `proxy_add_x_forwarded_for`). Draftroom reads the last address, because clients can forge the earlier ones.

### Invitation mail delivery

Out of the box, the server **does not send real email**. Invitations are delivered to a local file mail sink that writes one `0600` JSON file per recipient into `MAIL_SINK_DIR` (including the one-time `#invite=...` URL). To deliver real email in production, start the server programmatically with `startCollabServer({ ..., mailSender })` and provide your own `MailSenderInterface` implementation (for example backed by SMTP or a transactional mail API).

### Remote MCP server (cloud agents without an open editor)

The collaboration server serves MCP over Streamable HTTP at `<PUBLIC_URL>/mcp` (locally `http://127.0.0.1:4176/mcp`). Cloud and CLI agents can inspect and edit a shared document even when no Draftroom browser tab or desktop app is open.

1. **Create an agent token from the Share dialog**: Open a shared document as an **Editor** or **Admin**, open **Share**, and scroll to **Remote MCP agents**. Enter a name, pick a role (`Viewer` or `Editor`, capped at your own role), optionally pick an expiry, and choose **Create token**. Copy the token immediately—it is shown once, stored hashed in SQLite, and listed with its last-used timestamp.
2. **Connect your MCP client**: Point your Streamable HTTP MCP client at `<PUBLIC_URL>/mcp` and send `Authorization: Bearer <token>` (credentials in URL query parameters are rejected). Open editors see remote agent edits live as one undoable server patch per tool call and show the agent in presence until its session ends.
3. **Or sign in with OAuth 2.1 + PKCE**: Clients supporting the MCP authorization spec can point directly at `<PUBLIC_URL>/mcp`. The server advertises `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`, supports public dynamic client registration (`/oauth/register`) with exact `https://` or loopback `http://` redirect matching, requires PKCE `S256`, and displays a consent page naming the client, document, role, and where access is sent. To sign in there, choose **Get sign-in code** under **Remote MCP agents** in the Share dialog. Approved OAuth grants appear in the Share dialog's **Remote MCP agents** list alongside manually created tokens.
4. **Revoke access immediately**: Click **Revoke** beside any token in the Share dialog (or remove / downgrade the member who created it). Open MCP SSE streams close immediately, the agent leaves presence, and its next call is rejected.
5. **Browser-only tools**: Pure document inspection and editing tools (pages, artboards, layers, styles, text, tokens, shaders, comments, guides, fill images, duplication, component overrides/links) run directly on the server with `measured: false`. Tools that require a browser renderer, layout engine, DOM parser, or per-tab UI state (`get_screenshot`, `get_computed_styles`, `get_selection`, `export`, `export_combined_pdf`, `get_jsx`, `export_jsx`, `get_jsx_component`, `export_jsx_component`, `write_html`, `write_jsx`, `write_jsx_component`, `generate_image`) return a clear `BrowserRequired` error instead of guessing rendered geometry. See [ADR 0007](docs/decisions/0007-remote-mcp.md) for the complete tool split.

## Desktop app

Run the Electron desktop shell against a local build:

```sh
pnpm desktop
```

Desktop tabs edit local `.draftroom` files with native open/save dialogs, file-change conflict detection, system fonts, multi-tab windows, vector PDF export, crash recovery, and local MCP. Press **Ctrl/Command + L** to copy a link to the open file or shared room. The link holds no credentials.

The desktop app also reads font collections (`.ttc`) and remembers the thumbnail you choose for each file. When you load missing Figma pictures, you can keep the Figma token in the system keyring and remove it there again.

### Sharing and multiplayer in the desktop app

Click **Share** in any desktop tab to upload the open document to a collaboration server, join from a pasted `#room=...` link, or accept a pasted `#invite=...` invitation link with the same dialogs as the web build.

- **Explicit server approval and exact CSP**: The desktop host validates and normalizes every server URL (`https://` anywhere, or `http://` only for loopback hosts) and prompts with a native confirmation dialog the first time you connect to a server. Only tabs using an approved server add that server's exact HTTP and WebSocket origins to `connect-src` (no wildcards); tabs without a room keep the baseline offline policy unchanged.
- **Lossless reload**: Because CSP is fixed when a page loads, activating a server reloads that tab while keeping the open document, unsaved edits, pre-share undo history, and pasted link in memory (never placing credentials in URLs).
- **Approved server management**: Remembered servers are stored in `<profile>/window.json` and can be removed from the **Approved collaboration servers** list in the Share dialog, which immediately revokes that server's CSP allowance on open tabs.
- **Room tab files and restart**: Entering a room detaches any previously opened `.draftroom` file so remote edits never silently overwrite local files on disk. Use **Save copy** (`Save` / `Save As`) to export a standalone `.draftroom` snapshot without binding the room to disk. Quitting and reopening the app restores open room tabs and replays offline edits saved in IndexedDB. Two desktop tabs, or a desktop tab and a browser, can collaborate in the same room with separate identities, and local MCP works in room tabs just like in local tabs.

### Open shared files in the desktop app

From the browser’s main menu, **Open in desktop app** opens the active shared room in Draftroom Desktop using a `draftroom://` link, carrying the current page and selected layer when there is one. Files stored only in this browser cannot be handed off, so the entry stays disabled with a short note.

**Open links in desktop app** is a per-browser setting (off by default). When enabled, opening a shared room link in the browser asks your computer to launch Draftroom Desktop and displays **Opened in the desktop app** with a **Continue here** button so you can still load the room in the browser without connecting in both places at once. A room you opened, shared or joined in a browser tab stays in that tab. View-only links keep their access level, and Draftroom Desktop asks before connecting to a collaboration server you have not approved.

A link never carries your sign-in. If you are signed in to the server only in your browser, the desktop app says so and asks for an invitation link before you can edit there.

See [ADR 0006](docs/decisions/0006-desktop-collaboration.md) for the full desktop collaboration design and [ADR 0008](docs/decisions/0008-links-and-offline-edits.md) for links and offline edits.

## Verify a change

```sh
pnpm --filter @draftroom/editor exec playwright install chromium
pnpm check
```

On NixOS the tests use system Chromium when available. The full check runs the inventory checker, type checks, lint, formatting, unit tests, unused-code checks, a production build, browser tests and a strict type check of the downloaded TSX. Lefthook runs the fast checks before commit.

[Feature inventory](docs/parity.md) explains what is implemented and what still needs reference testing. [The gap audit](docs/gap-audit.md) lists what Paper has and Draftroom does not have yet.

## Project structure

- [Core](packages/core/src/index.ts) defines the versioned document, commands, validation and camera math.
- [Editor](apps/editor/src) renders the document and handles gestures, properties, history and storage.
- [Browser tests](apps/editor/e2e/editor.spec.ts) exercise real editing workflows in Chromium.

See the [editor architecture decision](docs/decisions/0001-editor.md), [license](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md).
