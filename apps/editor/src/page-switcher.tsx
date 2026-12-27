import { useState, type ReactElement } from "react";
import { ChevronDown } from "lucide-react";
import { PageId, nextPageName, type DesignFile, type PageCommand } from "@draftroom/core";
import { Menu, type MenuAnchor } from "./menu.tsx";

/** The open page and a menu of the others, for when the left panel is minimized. */
export function PageSwitcher({
  design,
  readOnly,
  change,
}: {
  readonly design: DesignFile;
  readonly readOnly: boolean;
  readonly change: (command: PageCommand) => void;
}): ReactElement {
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  const { pages, activePageId } = design;

  // A checked entry leaves the menu open for the next setting. Choosing a page ends the choice.
  function choose(command: PageCommand) {
    setAnchor(null);
    change(command);
  }

  return (
    <>
      <button
        type="button"
        className="page-switcher"
        aria-label="Switch page"
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setAnchor({ x: box.left, y: box.bottom + 4 });
        }}
      >
        <span>{pages.find((page) => page.id === activePageId)?.name}</span>
        <ChevronDown aria-hidden="true" />
      </button>
      {anchor === null ? null : (
        <Menu
          label="Pages"
          groups={[
            pages.map(({ id, name }) => ({
              id,
              label: name,
              checked: id === activePageId,
              run: () => choose({ kind: "select", id }),
            })),
            readOnly
              ? []
              : [
                  {
                    id: "new-page",
                    label: "New page",
                    run: () =>
                      choose({
                        kind: "add",
                        id: PageId.make(crypto.randomUUID()),
                        name: nextPageName(pages),
                      }),
                  },
                ],
          ]}
          anchor={anchor}
          close={() => setAnchor(null)}
          passKey={() => false}
        />
      )}
    </>
  );
}
