# Paper observations

These notes record how Paper behaved on 2026-12-25. They come from Paper Desktop 0.5.19 for Linux, the web editor in Chrome on macOS, and Paper's public documentation. The web fixtures were original. Use the notes to specify Draftroom work and to write comparison reports. They are not comparison reports.

## Desktop app

The desktop app is an Electron window with tabs that loads the hosted editor. It needs a Paper account. PDF export prints HTML through Chromium, so text stays selectable. A High, Medium, or Low setting reduces embedded images only.

## Sharing

**Share** opens a dialog with one access choice, a **Copy link** button, an email field, and an **Invite** button. The access choices are "Anyone with the link can access" and "Only team members can access". People outside the team can only view.

## Comments

1. Choose the comment tool or press C, then click the canvas. A composer opens beside a pin.
2. After you send the comment, the pin shows the author's avatar. The thread shows the author, a relative time, the message, and a reply field.
3. **Mark as resolved** closes the thread, hides its pin, and shows a "Comment resolved" message with **Undo**.

A message has a reaction button and an actions menu. The right panel has a search field, an author filter, a page filter, and a switch that shows resolved comments. It sorts by newest, oldest, or page.

## Copied styles

The source was a 200 × 120 box and the target was a 90 × 60 box.

| Copied                                                                                        | Left unchanged                                                  |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Fill, radius, opacity, blend mode, filters, shadow, border width, border style, border colour | Position, width, height, flex direction, gap, padding, overflow |

## Filters

Eight filters are available: blur, brightness, contrast, grayscale, hue rotate, invert, saturation, and sepia. Each can apply to the layer or to its backdrop.

## Generated artwork

The image panel has a model menu and seven aspect ratios: 1:1, 3:2, 4:3, 16:9, 2:3, 3:4, and 9:16. The SVG panel has a separate model. No image was generated during this check.

## Not observed

- The font menu. Chrome asked for access to local fonts and the request was left unanswered.
- The Paper MCP tool list. The desktop app returns it only after sign-in.
- Behaviour with two people in one file.
