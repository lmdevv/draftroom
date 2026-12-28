/** Looks of the picker. They live in a closed shadow root, so no page style reaches them. */
export const pickerStyles = `
  .layer, .toast {
    font: 12px/16px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
    color: #f8fafc;
    text-align: left;
    direction: ltr;
  }
  .layer {
    position: fixed;
    inset: 0;
    pointer-events: none;
  }
  .cover {
    position: fixed;
    inset: 0;
    pointer-events: auto;
    cursor: crosshair;
    outline: none;
  }
  .busy .cover { cursor: progress; }
  .highlight {
    position: fixed;
    box-sizing: border-box;
    border: 2px solid #4f46e5;
    background: rgba(79, 70, 229, 0.1);
    border-radius: 3px;
  }
  .badge {
    position: fixed;
    display: flex;
    gap: 8px;
    padding: 4px 8px;
    border-radius: 6px;
    background: #0f172a;
    font-weight: 500;
    box-shadow: 0 6px 18px rgba(15, 23, 42, 0.28);
    white-space: nowrap;
    max-width: 360px;
    overflow: hidden;
  }
  .size { color: #a5b4fc; font-variant-numeric: tabular-nums; }
  .toolbar {
    position: fixed;
    left: 50%;
    bottom: 18px;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    border-radius: 12px;
    background: rgba(15, 23, 42, 0.94);
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.36);
    border: 1px solid rgba(148, 163, 184, 0.24);
    pointer-events: auto;
    user-select: none;
    white-space: nowrap;
  }
  .brand { font-weight: 600; color: #c7d2fe; }
  .hint { color: #cbd5e1; font-size: 11px; }
  button {
    all: unset;
    cursor: pointer;
    padding: 5px 9px;
    border-radius: 7px;
    background: rgba(255, 255, 255, 0.1);
    font-weight: 500;
  }
  button:hover { background: rgba(129, 140, 248, 0.35); }
  button.primary { background: #4f46e5; }
  button.primary:hover { background: #6366f1; }
  .busy button { opacity: 0.5; pointer-events: none; }
  .toast {
    position: fixed;
    right: 20px;
    bottom: 20px;
    max-width: 420px;
    padding: 12px 14px;
    border-radius: 10px;
    background: #0f172a;
    font-size: 13px;
    line-height: 18px;
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.36);
    border: 1px solid rgba(129, 140, 248, 0.35);
    pointer-events: auto;
  }
  .toast.error { border-color: rgba(248, 113, 113, 0.5); }
  .title { font-weight: 600; margin: 0; }
  .note { margin: 4px 0 0; color: #cbd5e1; font-size: 12px; }
`;
