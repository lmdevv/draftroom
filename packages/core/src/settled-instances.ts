import { Equal, Predicate, Struct } from "effect";
import type { Layer, LayerId, ThemeModeId } from "./model.ts";
import type { DesignFile } from "./pages.ts";

/** The parts of a file that number and theme token links take their values from. */
type LinkTables = {
  readonly [Table in "numberVariables" | "themeTokens" | "themeModes"]:
    | DesignFile[Table]
    | undefined;
};

/** Everything that decides the layers of an instance that the edit left alone. */
export type InstanceInputs = {
  /** The instance and all layers in it, in tree order. */
  readonly branch: readonly Layer[];
  /** The main component or variant that the instance shows. */
  readonly source: readonly Layer[];
  readonly main: LayerId;
  readonly container: Layer | undefined;
  readonly mode: ThemeModeId | null;
  /** Undefined when the file has nothing to link to. */
  readonly links: LinkTables | undefined;
  /** Whether overrides give up links that their layers no longer have. */
  readonly dropsLostLinks: boolean;
};

type Settled = { readonly inputs: InstanceInputs; readonly layers: readonly Layer[] };

/**
 * The last result per instance and way of settling. Nothing changes a layer in place, so the same
 * inputs give the same layers for as long as these objects exist.
 */
const settledInstances = {
  dropping: new WeakMap<Layer, Settled>(),
  keeping: new WeakMap<Layer, Settled>(),
};

function memoFor({ dropsLostLinks }: InstanceInputs) {
  return dropsLostLinks ? settledInstances.dropping : settledInstances.keeping;
}

export function sameItems<Item>(a: readonly Item[], b: readonly Item[]): boolean {
  return a === b || (a.length === b.length && a.every((item, index) => item === b[index]));
}

/** A room builds its token lists anew for every change, so equal ones count as the same. */
function sameTables(a: LinkTables | undefined, b: LinkTables | undefined): boolean {
  if (a === b) return true;

  return (
    a !== undefined &&
    b !== undefined &&
    Equal.equals(a.numberVariables, b.numberVariables) &&
    Equal.equals(a.themeTokens, b.themeTokens) &&
    Equal.equals(a.themeModes, b.themeModes)
  );
}

/**
 * Look up what an instance settled to before.
 *
 * The caller has to know that the edit left the whole branch alone. An edit inside an instance
 * depends on the file from before it too.
 */
export function knownInstance(inputs: InstanceInputs): readonly Layer[] | undefined {
  const [root] = inputs.branch;
  const known = root === undefined ? undefined : memoFor(inputs).get(root);

  return known !== undefined &&
    known.inputs.main === inputs.main &&
    known.inputs.container === inputs.container &&
    known.inputs.mode === inputs.mode &&
    sameItems(known.inputs.branch, inputs.branch) &&
    sameItems(known.inputs.source, inputs.source) &&
    sameTables(known.inputs.links, inputs.links)
    ? known.layers
    : undefined;
}

export function rememberInstance(inputs: InstanceInputs, layers: readonly Layer[]): void {
  const [root] = inputs.branch;

  if (root !== undefined) memoFor(inputs).set(root, { inputs, layers });
}

/** The earlier object when both layers hold the same, so that an untouched layer looks untouched. */
export function sameOrNext(prior: Layer | undefined, next: Layer): Layer {
  if (prior === undefined || prior === next) return next;
  const keys = Struct.keys(next);

  const isSame = (key: keyof Layer) => {
    const was = prior[key];
    const is = next[key];

    // Equal treats 0 and -0 as the same.
    return Object.is(was, is) || (!Predicate.isNumber(is) && Equal.equals(was, is));
  };

  return keys.length === Struct.keys(prior).length &&
    keys.every((key) => key in prior && isSame(key))
    ? prior
    : next;
}
