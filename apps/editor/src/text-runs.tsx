import { segmentText, type Layer, type Typography } from "@draftroom/core";
import type { ReactNode } from "react";
import { runStyle } from "./typography.ts";

/** Canvas links preview their styling without navigating away from the document. */
export function RichText({
  text,
  runs,
  type,
}: {
  text: string;
  runs: Layer["runs"];
  type: Typography;
}): ReactNode {
  if (!runs || runs.length === 0) return text;

  return segmentText(text, runs).map((run) => {
    const style = runStyle(run, type);

    return run.href === undefined ? (
      <span key={run.start} style={style}>
        {run.text}
      </span>
    ) : (
      <a
        key={run.start}
        style={style}
        href={run.href}
        rel="noopener noreferrer"
        tabIndex={-1}
        draggable={false}
        onClick={(event) => event.preventDefault()}
      >
        {run.text}
      </a>
    );
  });
}
