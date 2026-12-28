import { Schema } from "effect";

/** Supported documentation topics returned by the `get_guide` MCP tool. */
export const GuideTopic = Schema.Literals([
  "draftroom-mcp-instructions",
  "paper-mcp-instructions",
  "components/using",
  "components/creating",
  "components/extracting",
  "components/breaking-changes",
  "components/shaders",
  "figma-import",
  "image-generation",
  "mobile-status-bar",
]);

/** Validated guide topic identifier. */
export type GuideTopic = typeof GuideTopic.Type;

type GuideEntry = {
  readonly title: string;
  readonly content: string;
};

const generalInstructions: GuideEntry = {
  title: "Draftroom MCP workflow",
  content: [
    "# Working with Draftroom over MCP",
    "",
    "Draftroom is an HTML/CSS-aligned design editor with pages, artboards, nested frames, shapes, text, design tokens, theme modes, reusable components, procedural shaders, and canvas comments.",
    "",
    "## Inspect before editing",
    "- Call `get_basic_info` and `get_selection` first to read pages, root artboards, fonts, theme modes, and the user's current selection.",
    "- Use `find_nodes` to search by layer name, text content, CSS styles, component role, or bound tokens across all pages.",
    "- Use `get_tree_summary`, `get_children`, `get_node_info`, and `get_computed_styles` to inspect hierarchy, token bindings, and rendered geometry.",
    "- Call `get_tokens` to inspect color tokens, number variables, typography tokens, and theme overrides.",
    "- Call `get_font_family_info` with `family` or `familyNames` before choosing fonts.",
    "",
    "## Make atomic edits",
    "- Each mutating call applies in a single undo step and rejects the whole batch on invalid input.",
    "- Use `create_artboard`, `write_jsx` (or `write_html`), `duplicate_nodes`, `update_styles`, `set_text_content`, `rename_nodes`, `move_nodes`, `delete_nodes`, and page tools (`create_page`, `update_pages`, `arrange_pages`, `switch_page`) to build and refine layouts.",
    "- Verify visual changes with `get_screenshot` or `export`, then call `finish_working_on_nodes` to clear the active MCP badge on artboards.",
    "",
    "## Export clean code and assets",
    "- Use `get_jsx` and `get_jsx_component` when you need editing-oriented markup with internal layer IDs.",
    "- Use `export_jsx` and `export_jsx_component` for clean codebase-ready React/Tailwind markup without internal editor attributes.",
    "- Use `export` for single or multi-node raster/vector/PDF/MP4/WebM data, `export_combined_pdf` for multi-artboard PDFs, and `get_fill_image` for original full-resolution image fills.",
    "",
    "## Permissions and disconnect safety",
    "- Canvas connections start read-only; editing requires per-file user approval.",
    "- Personal file organization (`list_resources`, `rename_resource`, `move_resources`, `archive_resources`, `unarchive_resources`, `open_file`, and the file/folder tools) requires a separate file-management connection.",
    "- If an edit returns `OutcomeUnknown` after a disconnect, inspect the document before retrying.",
  ].join("\n"),
};

const guides: Readonly<Record<GuideTopic, GuideEntry>> = {
  "draftroom-mcp-instructions": generalInstructions,
  "paper-mcp-instructions": generalInstructions,
  "components/using": {
    title: "Using components in Draftroom",
    content: [
      "# Using Components",
      "",
      "## Discovering components",
      '- Call `find_nodes` with `role: "component"` to list main components, `role: "variant"` for variant frames, or `role: "instance"` for placed instances.',
      "- Call `get_jsx_component` with `componentId` or `nodeId` to inspect a component's prop definitions (`variant`, `text`, `boolean`), content slots (`children` and named slot props), variant frames, and code link metadata.",
      "",
      "## Placing and customizing instances",
      '- Insert component instances inside `write_jsx` using a PascalCase tag matching the component name (e.g. `<Button variant="Secondary" label="Save" />`) or `<x-draftroom-instance component-id="..." />`.',
      "- Fill a component's content slots inline with JSX children for the default `children` slot and JSX-valued props for named slots (e.g. `<Card header={<p>Top</p>}><p>Body</p></Card>`). Pass `{null}` to explicitly leave a slot empty even when the main component defines default content.",
      '- To edit a slot on an existing instance, call `write_jsx` or `write_html` with `targetNodeId` set to the instance ID, `slot` set to the slot name (e.g. `"children"` or `"header"`), and `mode: "insert-children"` (replaces untouched defaults or appends to existing custom content) or `mode: "replace"` (replaces all content inside that slot while keeping the slot frame intact).',
      '- For a property name that JSX cannot spell, such as "Show dot", use a literal spread `<Badge {...{"Show dot": false}} />` or camel case `<Badge showDot={false} />`.',
      "- An instance takes its size (`width`, `height`, `minWidth`, `maxWidth`, `minHeight`, `maxHeight`), `opacity`, and position from `style` when placed. You can also resize or style an instance and its layers with `update_styles` or `update_props`, and the reply has a `note` when an inline placement style was not applied.",
      "- You can also clone an existing instance or component with `duplicate_nodes` (duplicating a main component creates a linked instance).",
      "- Update variant choices, text slots, boolean visibility slots, and per-slot overrides (including `width`, `height`, `widthSizing`, `heightSizing`) on existing instances in one undo step with `update_props`.",
      "- Clear specific slot overrides, specific override fields (`size`, `width`, `height`, `widthSizing`, `heightSizing`, `text`, `hidden`, `opacity`, `fill`, `typography`, `border`, `radius`, `outline`, `shadows`, `filters`, `layout`, `exports`), or all overrides with `reset_overrides`.",
      "- Layers inside a filled content slot are ordinary layers with their own IDs: edit, reorder, move, duplicate, or delete them with standard layer tools. Deleting all layers in a slot keeps it empty; reset slots to restore main-component defaults.",
      "",
      "## Code links",
      "- Associate a main component with your codebase via `set_component_link` (`importPath`, `exportName`, optional `isDefault`). Linked instances emit imports in `get_jsx` and `export_jsx`.",
    ].join("\n"),
  },
  "components/creating": {
    title: "Creating and updating components",
    content: [
      "# Creating Components",
      "",
      "## Authoring a main component",
      "- Use `write_jsx_component` with `name`, `jsx` (or `html`), and optional `props` to create a new main component in a single undo step.",
      "- Supported prop kinds:",
      '  - `variant`: `{ kind: "variant", name, defaultValue }`',
      '  - `text`: `{ kind: "text", name, slotName }` (targets a text layer by `layer-name` or `slot` ID)',
      '  - `boolean`: `{ kind: "boolean", name, slotName }` (toggles visibility of a named slot layer)',
      '  - `slot`: `{ kind: "slot", name, slotName }` (marks a frame inside the component as a content slot; `"children"` is the default slot)',
      '- You can also declare content slots directly in JSX with `{props.children}` or `{props.header}` (or `{props.header === undefined ? (<p>Default</p>) : props.header}` for default slot content; `??` works too), or with `data-content-slot="header"` in HTML. Give each slot an element of its own inside the outermost element.',
      "- Give every editable child layer a clear `layer-name` attribute so slot bindings stay stable across updates.",
      "",
      "## Updating an existing component",
      "- Pass `componentId` to `write_jsx_component` to update an existing main component in place. Draftroom matches child layers and content slots across updates, preserves existing overrides and filled slot content, and propagates changes to all instances in one undo step. Component TSX modules from `get_jsx_component` and `export_jsx_component` round-trip back through `write_jsx_component`.",
    ].join("\n"),
  },
  "components/extracting": {
    title: "Extracting components for codebases",
    content: [
      "# Extracting Components to Code",
      "",
      "- Call `export_jsx_component` with `componentId` or `nodeId` to generate a clean TypeScript React module (`.tsx`) without internal editor IDs or editor-only attributes. Content slots emit `ReactNode` props (`children` and named slot props) with any main-component children as JSX fallbacks.",
      '- Choose `styles: "inline"` (default) for React style objects or `styles: "tailwind"` for Tailwind CSS utility classes.',
      "- Set `liveShaders: true` to emit `@paper-design/shaders-react` elements for shader layers instead of baked raster fallbacks.",
      "- Call `export_jsx` on any frame or artboard to export clean JSX without internal node IDs. Any instances whose main component has a `set_component_link` entry are emitted as imported component calls with filled `children` and named slot props.",
      "- Call `get_jsx` when you need internal layer IDs and `data-content-slot` markers in the markup. Its inline-style and Tailwind output for plain frames, shapes, text, images and shaders also works in `write_jsx`, which creates new layers and turns unlinked component instances into plain layers. Use `export_jsx` for vector paths and linked components.",
      "- `write_jsx` accepts the output of `export_jsx`: inline styles or the Tailwind classes that Draftroom writes, vector paths, shaders, links, borders, and imported components (including slot children and named slot props) that this file has. It refuses other classes by name, `liveShaders` elements, scripts, event handlers, unsafe URLs, and modules with component props.",
      "- `write_jsx_component` accepts component TSX modules produced by `get_jsx_component` and `export_jsx_component`, round-tripping content slots and default content.",
      '- To copy existing layers exactly, use `duplicate_nodes` or `<x-draftroom-clone node-id="..." />` in `write_jsx`.',
    ].join("\n"),
  },
  "components/breaking-changes": {
    title: "Avoiding breaking component changes",
    content: [
      "# Safe Component Updates",
      "",
      "When updating a main component with `write_jsx_component`:",
      "- Keep `layer-name`, layer kind (`Text`, `Frame`, `Rectangle`, `Ellipse`), content slot names, and nesting stable for any layer bound to a `text`, `boolean`, or `slot` prop. Draftroom preserves slot IDs, instance overrides, and filled slot content when those match.",
      "- Renaming a content slot on the same frame keeps filled content inside that slot in every instance. Stopping a frame from being a slot or deleting the slot frame never drops filled instance content: Draftroom rescues those layers as siblings right after the instance so they remain editable and undoable.",
      "- Switching an instance to a variant keeps filled content for every content slot with the same name and rescues filled content from slots absent in the target variant.",
      "- Removing a variant option that instances currently reference fails validation so existing instances are never silently corrupted. Update affected instances with `update_props` before removing a variant.",
      "- If an instance change cannot be stored as an override or inside a content slot (such as structural edits outside a slot), Draftroom rejects the batch with `InvalidEdit` rather than dropping your work.",
    ].join("\n"),
  },
  "components/shaders": {
    title: "Procedural shaders in Draftroom",
    content: [
      "# Procedural Shaders",
      "",
      "- Call `list_shaders` (optionally filtered by `group` or `kind`) to discover all built-in shader kinds, presets, color limits, image requirements, and parameter bounds.",
      "- Call `set_shader_fill` to create a new shader layer (omit `nodeId`, pass `kind`, plus optional `targetNodeId` or `pageId`, `preset`, `colors`, `params`, `speed`, `paused`, `frame`, `scale`, `rotation`, `offsetX`, `offsetY`, `fit`) or update an existing layer's shader fill (pass `nodeId`).",
      "- Pass `liveShaders: true` to `export_jsx`, `export_jsx_component`, `get_jsx`, or `get_jsx_component` to emit `@paper-design/shaders-react` components.",
      '- Animated shaders can be exported as deterministic MP4 videos via `export` with `format: "mp4"` and `durationSeconds`.',
    ].join("\n"),
  },
  "figma-import": {
    title: "Importing designs from Figma",
    content: [
      "# Figma Import in Draftroom",
      "",
      "- Draftroom imports Figma designs directly in the editor via clipboard paste (copy layers in Figma and paste into Draftroom) or by opening an exported Figma JSON/clipboard file in the editor UI.",
      "- There is no remote Figma API MCP tool; keep the user's Figma files local and import them through the editor.",
      "- Once imported into the active document, every converted frame, vector path, text layer, gradient, and image fill is immediately inspectable and editable through standard Draftroom MCP tools (`get_basic_info`, `find_nodes`, `get_node_info`, `update_styles`, `export_jsx`, etc.).",
    ].join("\n"),
  },
  "image-generation": {
    title: "Generating and inspecting artwork",
    content: [
      "# Image Generation and Image Fills",
      "",
      '- Call `generate_image` with a `prompt` to create artwork. By default it generates an offline 512x512 PNG without contacting external services; set `format` to `"svg"` for editable vector paths or `"gif"` for an animated loop.',
      "- Omit `targetNodeId` to place a new layer beside existing artboards, pass a frame ID to insert inside it, or pass a layer with an image fill to replace its raster fill in place.",
      "- Passing an OpenRouter `model` ID requires a configured host key and explicit user confirmation before any paid request runs.",
      "- Call `get_fill_image` with a `nodeId` (and optional `fillIndex`) to retrieve a layer's original full-resolution embedded image fill without re-rasterizing.",
    ].join("\n"),
  },
  "mobile-status-bar": {
    title: "Mobile artboards and status bars",
    content: [
      "# Designing Mobile Screens and Status Bars",
      "",
      "- Create mobile artboards with `create_artboard` using standard phone sizes such as `402x874` (iPhone 18 Pro) or `375x667` (iPhone SE).",
      '- Build a reusable status bar at the top of the frame (typically `44px` to `54px` tall, full width, horizontal flex layout with `justifyContent: "space-between"`, `alignItems: "center"`, and `padding: "0 24px"`) showing the time on the left and signal/battery indicators on the right.',
      "- Pin the status bar to the top of the artboard or place it as the first child of a column stack so content starts cleanly below the safe area.",
      "- Promote a shared status bar to a component with `write_jsx_component` (for example with light/dark variants) so multiple mobile screens stay consistent.",
    ].join("\n"),
  },
};

/** Returned payload of the `get_guide` MCP tool. */
export type GuideDocument = {
  readonly topic: GuideTopic;
  readonly title: string;
  readonly availableTopics: readonly GuideTopic[];
  readonly content: string;
};

/** Return the original Draftroom MCP guide for a validated topic. */
export function getGuide(topic: GuideTopic): GuideDocument {
  const entry = guides[topic];

  return {
    topic,
    title: entry.title,
    availableTopics: [...GuideTopic.literals],
    content: entry.content,
  };
}
