import type { WebSnapshotOmission } from "@draftroom/core";
import { cleanSvg } from "@draftroom/page-snapshot";
import { prepareSnapshotDocument } from "../../src/snapshot-sandbox.ts";

const field = document.querySelector("textarea");

const output = document.querySelector("output");

if (field !== null && output !== null) {
  // Whatever is written into the field comes back cleaned, once as a page and once as a drawing.
  field.addEventListener("input", () => {
    const omissions = new Set<WebSnapshotOmission>();
    const markup = cleanSvg(field.value, omissions);

    output.textContent = JSON.stringify({
      prepared: prepareSnapshotDocument(field.value),
      drawing: { markup, omissions: Array.from(omissions) },
    });
  });
  output.textContent = "ready";
}
