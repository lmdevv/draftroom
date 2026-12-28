# Shaders, components, pasted HTML and generated artwork in Paper and Draftroom, 2026-12-27

Paper ran as its web editor in Chrome on macOS, with a 1484 × 1066 window. Draftroom ran at `cff2662` in Chromium on Linux. All drawings were made for this comparison. Nothing was generated in Paper, so its image quota was not used.

## Shaders

Both editors open the library with **S** and list the same 30 shaders in the same three groups: 7 image filters, 3 logo animations and 20 effects.

| Behavior          | Paper                                                                      | Draftroom at `cff2662`                           |
| ----------------- | -------------------------------------------------------------------------- | ------------------------------------------------ |
| Library window    | Centered, four pictures in a row, no search                                | A list of names above the toolbar, with a search |
| New layer         | 800 × 600, top level, centered, even with a frame selected                 | 320 × 240                                        |
| Presets           | Buttons. The names and values are those of the open source shader package  | A menu with other names, values and defaults     |
| Panel             | Presets, Image or Shape, Parameters, own sections, Transform, colors, Fill | One list inside the fill                         |
| Units             | Percent and degrees                                                        | Plain numbers                                    |
| Optional sections | Grain, Margins, Distortion and others open with a plus button              | Always shown                                     |
| Pause             | Set Speed to 0                                                             | A pause button, and Speed                        |

The size, defaults, presets, panel and pictures are being changed to match. Draftroom keeps its search and its pause button.

## Components

| Behavior                   | Paper                                                                    | Draftroom at `cff2662`                             |
| -------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------- |
| Create from a frame        | The frame becomes an instance. An agent edits the main component as code | The frame becomes the main component on the canvas |
| Components tab             | Count, search, and a row with a picture for each component               | Only the controls of the selected layer and a menu |
| Click a row                | Adds an instance in the middle of the canvas                             | No rows                                            |
| Drag a row                 | Drops an instance on the canvas, in a frame or in a stack                | No rows                                            |
| Rename a component         | Instances that carry its name are renamed too                            | No rename in the tab                               |
| Delete a component         | At once, and its instances keep their look                               | No delete in the tab                               |
| Selected instance          | Pink frame, handles and size label                                       | The same color as other layers                     |
| Detach instance, then undo | An ordinary frame with the same look. Undo brings the instance back      | The same                                           |

The tab is being changed to match. Draftroom keeps main components on the canvas, with variants and properties that can be edited there.

## Pasted HTML

Both read inline styles.

| Style                                                      | Paper                               | Draftroom at `cff2662`                     |
| ---------------------------------------------------------- | ----------------------------------- | ------------------------------------------ |
| Padding that differs per side                              | Kept                                | Lost. Fixed on a branch that is not merged |
| Margins, also negative and `auto`                          | Kept, and listed under Other styles | Lost                                       |
| `align-self`, `flex-grow`, `order`, `z-index`, `translate` | Kept                                | Lost, except Fill and Stretch              |
| `rem`, `em`, `vw`, `calc()`                                | Kept with their unit                | Lost                                       |
| A `<style>` block with classes                             | Layers without any style            | A web snapshot with every style            |
| Tailwind classes                                           | Layers without any style            | Layers without any style                   |
| Headings, lists and buttons                                | Plain text at 16 px                 | The same                                   |

Since then Draftroom keeps padding per side, margins and the item styles, and lists margins and item styles under **Other styles**.

## Generated images and vectors

| Behavior       | Paper                                                              | Draftroom                                                     |
| -------------- | ------------------------------------------------------------------ | ------------------------------------------------------------- |
| Shortcuts      | Command+Shift+I for an image, Command+Shift+J for an SVG           | The same                                                      |
| Prompt bar     | At the bottom of the canvas with a prompt, model, ratio and create | The same, with a key setting and a notice about cost          |
| Ratios         | 1:1, 3:2, 4:3, 16:9, 2:3, 3:4, 9:16                                | The same, limited to what the chosen models support           |
| Several models | Variety pack sends the prompt to four models                       | Compare 4 models uses the same four                           |
| Image models   | 11 choices, among them Ideogram 4.6                                | 10 choices. OpenRouter does not offer Ideogram                |
| Vector models  | Two QuiverAI models                                                | Two Recraft vector models. OpenRouter does not offer QuiverAI |
| Image tools    | Vectorize, Extract colors and Remove background                    | The same                                                      |
| Payment        | Part of the Paper plan                                             | The user's own OpenRouter account                             |

One paid Draftroom request on 2026-12-27 returned a picture. No request was sent in Paper, so the pictures themselves were not compared.

## Connecting an agent

| Behavior      | Paper                                                                                                  | Draftroom                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Agents        | Claude, Codex, Cursor, OpenCode, Antigravity, GitHub Copilot, VS Code, fx, other agents and remote MCP | The same, with Claude Code and Claude Desktop apart. Antigravity and fx were added after this comparison |
| How           | The desktop app writes the agent's settings with one click                                             | The same, after a preview of the file and the entry, with a backup                                       |
| VS Code       | An install button for the editor                                                                       | A snippet for `.vscode/mcp.json`, and one click for the Copilot settings file                            |
| First prompts | Three example prompts to copy                                                                          | The same, added after this comparison                                                                    |
| Remote        | `https://mcp.paper.design` with a Paper sign-in                                                        | The address of the user's own Draftroom server                                                           |

Paper's settings formats were read from its public documentation. No agent was connected and no settings were changed.
