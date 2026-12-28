import { createElement, useState } from "react";
import { createRoot } from "react-dom/client";

/** Fields that React controls. React copies every typed letter into their default values. */
const fields = {
  person: { placeholder: "Your name" },
  address: { type: "email" },
  card: { name: "cardnumber" },
  shown: { type: "text", name: "password" },
  secret: { type: "password" },
  amount: { type: "number" },
} as const;

function Field({ id, tag = "input", ...rest }: { readonly id: string; readonly tag?: string }) {
  const [value, setValue] = useState("");

  return createElement(tag, {
    id,
    value,
    ...rest,
    onChange: ({ target }: { readonly target: HTMLInputElement }) => setValue(target.value),
  });
}

const container = document.querySelector("#app");

if (container !== null)
  createRoot(container).render(
    createElement(
      "form",
      { id: "root", style: { display: "grid", gap: 8, width: 300 } },
      ...Object.entries(fields).map(([id, props]) =>
        createElement(Field, { key: id, id, ...props }),
      ),
      createElement(Field, { key: "note", id: "note", tag: "textarea" }),
    ),
  );
