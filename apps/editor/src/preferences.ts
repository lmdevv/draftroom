import { useState } from "react";
import { Effect, Schema } from "effect";
import { ColorNotation, HueChangeRule } from "@draftroom/core";
import type { WheelOptions } from "./wheel.ts";

class PreferenceStorageError extends Schema.TaggedError<
  PreferenceStorageError,
  { readonly brand: unique symbol }
>()("PreferenceStorageError", {
  key: Schema.String,
  operation: Schema.Literals(["read", "write"]),
}) {}

type PreferenceOptions<T> = {
  readonly key: string;
  readonly codec: Schema.Codec<T, string>;
  readonly defaultValue: T;
  readonly readWarning: string;
  readonly saveWarning: string;
};

type PreferenceState<T> = {
  readonly value: T;
  readonly warning: string | null;
};

type LocalPreference<T> = PreferenceState<T> & {
  readonly update: (value: T) => void;
  readonly change: (edit: (value: T) => T) => void;
};

const loadPreference = Effect.fn("preference.load")(function* <T>(
  key: string,
  codec: Schema.Codec<T, string>,
  defaultValue: T,
) {
  const encoded = yield* Effect.try({
    try: () => localStorage.getItem(key),
    catch: () => new PreferenceStorageError({ key, operation: "read" }),
  });

  return encoded === null ? defaultValue : yield* Schema.decodeEffect(codec)(encoded);
});

const savePreference = Effect.fn("preference.save")(function* <T>(
  key: string,
  codec: Schema.Codec<T, string>,
  value: T,
) {
  const encoded = yield* Schema.encodeEffect(codec)(value);
  yield* Effect.try({
    try: () => localStorage.setItem(key, encoded),
    catch: () => new PreferenceStorageError({ key, operation: "write" }),
  });
});

/** Persist a schema-validated editor preference in browser storage. Save only explicit edits; failed writes still apply to this tab. */
export function useLocalPreference<T>(options: PreferenceOptions<T>): LocalPreference<T> {
  const [state, setState] = useState<PreferenceState<T>>(() =>
    Effect.runSync(
      loadPreference(options.key, options.codec, options.defaultValue).pipe(
        Effect.match({
          onFailure: () => ({
            value: options.defaultValue,
            warning: options.readWarning,
          }),
          onSuccess: (value) => ({ value, warning: null }),
        }),
      ),
    ),
  );

  function update(value: T) {
    const warning = Effect.runSync(
      savePreference(options.key, options.codec, value).pipe(
        Effect.match({
          onFailure: () => options.saveWarning,
          onSuccess: () => null,
        }),
      ),
    );

    setState({ value, warning });
  }

  /** Edit the stored value, which another tab or a finished export may have changed since. */
  function change(edit: (value: T) => T) {
    const latest = Effect.runSync(
      loadPreference(options.key, options.codec, options.defaultValue).pipe(
        Effect.orElseSucceed(() => state.value),
      ),
    );

    update(edit(state.warning === null ? latest : state.value));
  }

  return { ...state, update, change };
}

const deepSelectionPreference: PreferenceOptions<boolean> = {
  key: "draftroom.deep-selection.v1",
  codec: Schema.fromJsonString(Schema.Boolean),
  defaultValue: false,
  readWarning: "Could not read deep selection. Using the default until you change it.",
  saveWarning: "Could not save deep selection. Changes apply to this tab only.",
};

/** Browser-persisted deep selection toggle state and storage warning for the active tab. */
export type DeepSelection = {
  /** Whether pointer clicks target nested layers directly by default. */
  readonly enabled: boolean;
  /** Storage warning shown after a read or save failure, or `null` when healthy. */
  readonly warning: string | null;
  /** Apply a new deep selection state to this tab and persist it when storage is available. */
  readonly update: (enabled: boolean) => void;
};

/** Save only explicit deep selection edits. A failed write still applies to this tab. */
export function useDeepSelection(): DeepSelection {
  const { value: enabled, warning, update } = useLocalPreference(deepSelectionPreference);

  return { enabled, warning, update };
}

const numberZoomPreference: PreferenceOptions<boolean> = {
  key: "draftroom.number-zoom.v1",
  codec: Schema.fromJsonString(Schema.Boolean),
  defaultValue: false,
  readWarning: "Could not read the number key setting. Number keys set the opacity.",
  saveWarning: "Could not save the number key setting. It applies to this tab only.",
};

/** Whether plain number keys zoom instead of setting the opacity. */
export function useNumberZoom(): LocalPreference<boolean> {
  return useLocalPreference(numberZoomPreference);
}

const wheelPreference: PreferenceOptions<WheelOptions> = {
  key: "draftroom.wheel.v1",
  codec: Schema.fromJsonString(Schema.Struct({ zoom: Schema.Boolean, invert: Schema.Boolean })),
  defaultValue: { zoom: false, invert: false },
  readWarning: "Could not read wheel settings. Scrolling pans until you change a setting.",
  saveWarning: "Could not save wheel settings. Changes apply to this tab only.",
};

export type WheelSettings = LocalPreference<WheelOptions>;

export function useWheelSettings(): WheelSettings {
  return useLocalPreference(wheelPreference);
}

const navigationOptions = Schema.Struct({
  rightClickPan: Schema.Boolean,
  zoomCentersSelection: Schema.Boolean,
  reduceAgentMotion: Schema.Boolean,
});

const navigationPreference: PreferenceOptions<typeof navigationOptions.Type> = {
  key: "draftroom.navigation.v1",
  codec: Schema.fromJsonString(navigationOptions),
  defaultValue: { rightClickPan: false, zoomCentersSelection: false, reduceAgentMotion: false },
  readWarning: "Could not read navigation settings. Using the defaults until you change one.",
  saveWarning: "Could not save navigation settings. Changes apply to this tab only.",
};

/** Browser-persisted panning, zoom and agent motion settings, apart from every document. */
export function useNavigationPreferences(): LocalPreference<typeof navigationOptions.Type> {
  return useLocalPreference(navigationPreference);
}

const googleFontsPreference: PreferenceOptions<boolean> = {
  key: "draftroom.google-fonts.v1",
  codec: Schema.fromJsonString(Schema.Boolean),
  defaultValue: true,
  readWarning: "Could not read Google Fonts preference. Using the default until you change it.",
  saveWarning: "Could not save Google Fonts preference. Changes apply to this tab only.",
};

const openLinksInDesktopPreference: PreferenceOptions<boolean> = {
  key: "draftroom.open-links-in-desktop.v1",
  codec: Schema.fromJsonString(Schema.Boolean),
  defaultValue: false,
  readWarning:
    "Could not read the desktop link setting. Links will open in this browser until you change it.",
  saveWarning: "Could not save the desktop link setting. Changes apply to this tab only.",
};

/** Browser storage key for the "Open links in desktop app" setting. */
export const OPEN_LINKS_IN_DESKTOP_KEY = openLinksInDesktopPreference.key;

/** Read the per-browser "Open links in desktop app" preference before mounting the editor. */
export function isOpenLinksInDesktopEnabled(): boolean {
  if (!("localStorage" in globalThis)) return openLinksInDesktopPreference.defaultValue;

  return Effect.runSync(
    loadPreference(
      openLinksInDesktopPreference.key,
      openLinksInDesktopPreference.codec,
      openLinksInDesktopPreference.defaultValue,
    ).pipe(Effect.orElseSucceed(() => openLinksInDesktopPreference.defaultValue)),
  );
}

/** Browser-persisted setting controlling whether room links automatically hand off to desktop. */
export function useOpenLinksInDesktop(): LocalPreference<boolean> {
  return useLocalPreference(openLinksInDesktopPreference);
}

let googleFontsTabFallback: boolean | undefined;

/** Read the shared Google Fonts privacy preference outside React (used by exports and MCP). */
export function isGoogleFontsEnabled(): boolean {
  if (googleFontsTabFallback !== undefined) return googleFontsTabFallback;

  if (!("localStorage" in globalThis)) return googleFontsPreference.defaultValue;

  return Effect.runSync(
    loadPreference(
      googleFontsPreference.key,
      googleFontsPreference.codec,
      googleFontsPreference.defaultValue,
    ).pipe(Effect.orElseSucceed(() => googleFontsPreference.defaultValue)),
  );
}

/** Browser-persisted toggle controlling whether Draftroom may contact Google Fonts. */
export type GoogleFontsPreference = {
  /** Whether on-demand fetches to Google Fonts are allowed. */
  readonly enabled: boolean;
  /** Storage warning shown after a read or save failure, or `null` when healthy. */
  readonly warning: string | null;
  /** Apply a new Google Fonts preference and persist it when storage is available. */
  readonly update: (enabled: boolean) => void;
};

/** Allow the user to turn off all network requests to Google Fonts. */
export function useGoogleFontsPreference(): GoogleFontsPreference {
  const { value: enabled, warning, update: rawUpdate } = useLocalPreference(googleFontsPreference);

  function update(next: boolean) {
    rawUpdate(next);

    const persisted = Effect.runSync(
      loadPreference(
        googleFontsPreference.key,
        googleFontsPreference.codec,
        googleFontsPreference.defaultValue,
      ).pipe(Effect.orElseSucceed(() => undefined)),
    );

    googleFontsTabFallback = persisted === next ? undefined : next;
  }

  return { enabled, warning, update };
}

const colorPickerOptions = Schema.Struct({
  notation: ColorNotation,
  hueRule: HueChangeRule,
});

/** Device-local floating color picker view settings (notation and hue-change rule). */
export type ColorPickerPreferences = typeof colorPickerOptions.Type;

const colorPickerPreference: PreferenceOptions<ColorPickerPreferences> = {
  key: "draftroom.color-picker.v1",
  codec: Schema.fromJsonString(colorPickerOptions),
  defaultValue: { notation: "hex", hueRule: "closest" },
  readWarning: "Could not read color picker settings. Using defaults until you change one.",
  saveWarning: "Could not save color picker settings. Changes apply to this tab only.",
};

/** Persist the floating color picker notation and hue-change rule on this device. */
export function useColorPickerPreferences(): LocalPreference<ColorPickerPreferences> {
  return useLocalPreference(colorPickerPreference);
}

const dashboardViewSchema = Schema.Literals(["grid", "list"]);

/** Persisted layout mode for the personal file dashboard. */
export type DashboardView = typeof dashboardViewSchema.Type;

const dashboardViewPreference: PreferenceOptions<DashboardView> = {
  key: "draftroom.dashboard-view.v1",
  codec: Schema.fromJsonString(dashboardViewSchema),
  defaultValue: "grid",
  readWarning: "Could not read dashboard view. Using grid view until you change it.",
  saveWarning: "Could not save dashboard view. Changes apply to this tab only.",
};

/** Browser-persisted grid or list layout for the personal file dashboard. */
export function useDashboardView(): LocalPreference<DashboardView> {
  return useLocalPreference(dashboardViewPreference);
}

const panelSizesSchema = Schema.Struct({
  sidebarWidth: Schema.NullOr(Schema.Finite),
  pageListHeight: Schema.NullOr(Schema.Finite),
});

/** Browser-persisted left sidebar width and page list height (`null` means default). */
export type PanelSizes = typeof panelSizesSchema.Type;

const panelSizesPreference: PreferenceOptions<PanelSizes> = {
  key: "draftroom.panel-sizes.v1",
  codec: Schema.fromJsonString(panelSizesSchema),
  defaultValue: { sidebarWidth: null, pageListHeight: null },
  readWarning: "Could not read panel sizes. Using defaults until you resize a panel.",
  saveWarning: "Could not save panel sizes. Changes apply to this tab only.",
};

/** Persist the left sidebar width and page list height per browser, outside any document. */
export function usePanelSizes(): LocalPreference<PanelSizes> {
  return useLocalPreference(panelSizesPreference);
}

const recentFileUsageSchema = Schema.Record(Schema.String, Schema.Finite);

/** Per-browser timestamps of when each local file was last opened or created. */
export type RecentFileUsage = typeof recentFileUsageSchema.Type;

const recentFileUsagePreference: PreferenceOptions<RecentFileUsage> = {
  key: "draftroom.recent-files.v1",
  codec: Schema.fromJsonString(recentFileUsageSchema),
  defaultValue: {},
  readWarning: "Could not read recent file order. Ordering by last edit instead.",
  saveWarning: "Could not save recent file order. Changes apply to this tab only.",
};

/** Persist per-browser last-used timestamps for ordering the dashboard Recents view. */
export function useRecentFileUsage(): LocalPreference<RecentFileUsage> {
  return useLocalPreference(recentFileUsagePreference);
}
