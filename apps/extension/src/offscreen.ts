import { getChromeApi } from "./chrome-api.ts";

/**
 * Write to the clipboard from a page of the extension. On the captured page, a listener could read
 * the text or replace it, and pages without HTTPS have no clipboard of their own.
 */
function writeClipboard(text: string): boolean {
  let written = false;

  const write = (event: ClipboardEvent) => {
    event.preventDefault();
    event.clipboardData?.setData("text/plain", text);
    written = event.clipboardData !== null;
  };

  // Copying needs a selection. The listener puts the real text in its place.
  const selected = document.createElement("textarea");
  selected.value = " ";
  document.body.append(selected);
  selected.select();
  document.addEventListener("copy", write, { once: true });
  const accepted = document.execCommand("copy");
  document.removeEventListener("copy", write);
  selected.remove();

  return accepted && written;
}

const runtime = getChromeApi()?.runtime;

runtime?.onMessage.addListener((message, sender, answer) => {
  if (message.kind !== "write" || sender.id !== runtime.id || sender.tab !== undefined)
    return false;
  answer({ copied: writeClipboard(message.text) });

  return false;
});
