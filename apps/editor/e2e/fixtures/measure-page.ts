import { measurePage } from "@draftroom/page-snapshot";

const output = document.querySelector("output");

/** Copies the page it stands on, once with the usual time and once without any. */
async function measure(): Promise<void> {
  const usual = await measurePage(document, window, { source: "live", mode: "page" });

  const late = await measurePage(document, window, { source: "live", mode: "page", longest: 0 });

  if (output !== null)
    output.textContent = JSON.stringify({
      usual: { copied: usual?.copied },
      late: { copied: late?.copied },
    });
}

void measure();
