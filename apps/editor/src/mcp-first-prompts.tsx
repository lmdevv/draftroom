import { Copy } from "lucide-react";
import { useState, type ReactElement } from "react";

const prompts = [
  "Create a simple Hello World frame in Draftroom",
  "Create three color tokens in Draftroom and draw a swatch for each",
  "Look at my selection in Draftroom and suggest three improvements",
] as const;

/** Short prompts that show whether a newly connected agent can reach the file. */
export function FirstPrompts(): ReactElement {
  const [message, setMessage] = useState("");

  async function copy(prompt: string) {
    try {
      await navigator.clipboard.writeText(prompt);
      setMessage("Prompt copied. Paste it into your agent.");
    } catch {
      setMessage("Could not copy the prompt.");
    }
  }

  return (
    <section className="mcp-detail" aria-label="Run your first prompt">
      <span className="mcp-detail-label">Run your first prompt</span>
      <ul className="mcp-prompts">
        {prompts.map((prompt) => (
          <li key={prompt}>
            <button type="button" title="Copy prompt" onClick={() => void copy(prompt)}>
              <Copy aria-hidden="true" />
              {prompt}
            </button>
          </li>
        ))}
      </ul>
      <output className="mcp-detail-copy" aria-live="polite">
        {message}
      </output>
    </section>
  );
}
