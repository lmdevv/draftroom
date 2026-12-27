import "./choice-menu.css";
import { Check } from "lucide-react";
import { useId, useRef, type KeyboardEvent, type ReactElement, type ReactNode } from "react";

/** Keys that open a menu from its button, besides a click. */
export const openingKeys: ReadonlySet<string> = new Set(["Enter", " ", "ArrowDown", "ArrowUp"]);

/** One choice of a menu. A disabled one is shown but cannot be picked. */
export type MenuChoice<T extends string> = {
  readonly value: T;
  readonly label: string;
  readonly hint?: string;
  readonly disabled?: boolean;
};

/** Button that opens a menu to pick one value, by pointer or from the keyboard. */
export function ChoiceMenu<T extends string>({
  label,
  title = label,
  menuLabel,
  className,
  data,
  icon,
  options,
  value,
  onChange,
}: {
  /** Accessible name of the button. */
  readonly label: string;
  readonly title?: string;
  /** Accessible name of the menu. */
  readonly menuLabel: string;
  readonly className: string;
  readonly data?: Readonly<Record<`data-${string}`, string | undefined>>;
  readonly icon: ReactNode;
  readonly options: readonly MenuChoice<T>[];
  /** The current value, or `undefined` when the selected layers differ. */
  readonly value: T | undefined;
  readonly onChange: (value: T) => void;
}): ReactElement {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  function place() {
    const button = trigger.current?.getBoundingClientRect();
    const element = menu.current;

    if (button === undefined || element === null) return;
    element.style.right = String(Math.max(8, innerWidth - button.right)) + "px";
    element.style.top =
      String(Math.max(8, Math.min(button.bottom + 4, innerHeight - element.offsetHeight - 8))) +
      "px";
  }

  function choices() {
    return [
      ...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]:not(:disabled)") ?? []),
    ];
  }

  function open() {
    place();
    const items = choices();
    const selected = items.find((item) => item.getAttribute("aria-checked") === "true");
    (selected ?? items[0])?.focus();
  }

  function close() {
    menu.current?.hidePopover();
    trigger.current?.focus();
  }

  function onTriggerKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    if (!openingKeys.has(event.key)) return;
    event.preventDefault();
    event.stopPropagation();

    // The toggle event comes later, and the next key must already reach the menu.
    if (menu.current?.matches(":popover-open") === false) menu.current.showPopover();
    open();
  }

  function onMenuKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    event.stopPropagation();
    const items = choices();
    const focused = items.findIndex((item) => item === document.activeElement);

    switch (event.key) {
      case "ArrowDown":
        items.at((focused + 1) % items.length)?.focus();
        break;
      case "ArrowUp":
        items.at(Math.max(focused, 0) - 1)?.focus();
        break;
      case "Home":
        items[0]?.focus();
        break;
      case "End":
        items.at(-1)?.focus();
        break;
      case "Escape":
        close();
        break;
      case "Tab":
        // The browser moves on from the trigger, because the menu is closed by then.
        close();

        return;
      default:
        // Enter and Space press the focused option.
        return;
    }

    event.preventDefault();
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={className}
        {...data}
        aria-label={label}
        title={title}
        aria-haspopup="menu"
        popoverTarget={id}
        onKeyDown={onTriggerKey}
      >
        {icon}
      </button>
      <div
        ref={menu}
        id={id}
        role="menu"
        tabIndex={-1}
        aria-label={menuLabel}
        className="choice-menu"
        popover="auto"
        onKeyDown={onMenuKey}
        onToggle={(event) => {
          if (event.newState === "open" && !event.currentTarget.contains(document.activeElement))
            open();
        }}
      >
        {options.map((option) => {
          const selected = option.value === value;

          return (
            <button
              key={option.value}
              type="button"
              role="menuitemradio"
              aria-checked={selected}
              tabIndex={-1}
              disabled={option.disabled === true}
              className="choice-option"
              data-selected={selected ? "true" : undefined}
              onClick={() => {
                // Choosing the current value again must not add an undo step.
                if (!selected) onChange(option.value);
                close();
              }}
            >
              <span className="choice-check" aria-hidden="true">
                {selected ? <Check /> : null}
              </span>
              <span className="choice-label">
                {option.label}
                {option.hint === undefined ? null : <small>{option.hint}</small>}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}
