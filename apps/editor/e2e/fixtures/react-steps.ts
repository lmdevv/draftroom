import { createElement, useState } from "react";
import { createRoot } from "react-dom/client";

const names = ["One", "Two"];

/** A form in steps. A step that comes back is built again with the choices as its default values. */
function Steps() {
  const [step, setStep] = useState(1);
  const [ill, setIll] = useState(false);
  const [plan, setPlan] = useState("a");
  const [pick, setPick] = useState("One");

  return createElement(
    "div",
    { id: "root", style: { width: 300 } },
    createElement("button", { id: "go", onClick: () => setStep(3 - step) }, "Step"),
    step === 1 &&
      createElement(
        "div",
        null,
        createElement(
          "label",
          null,
          createElement("input", {
            id: "ill",
            type: "checkbox",
            checked: ill,
            onChange: () => setIll(!ill),
          }),
          "I have a chronic illness",
        ),
        ["a", "b"].map((value) =>
          createElement("input", {
            key: value,
            id: "plan-" + value,
            type: "radio",
            name: "plan",
            checked: plan === value,
            onChange: () => setPlan(value),
          }),
        ),
        createElement(
          "select",
          {
            id: "pick",
            value: pick,
            onChange: ({ target }: { readonly target: HTMLSelectElement }) => setPick(target.value),
          },
          names.map((name) => createElement("option", { key: name }, name)),
        ),
      ),
  );
}

const place = document.querySelector("#app");

if (place !== null) createRoot(place).render(createElement(Steps));
