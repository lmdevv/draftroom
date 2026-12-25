import { Schema } from "effect";
import { Typography } from "@draftroom/core";
import { useLocalPreference } from "./preferences.ts";

const emptyFavourites: readonly Typography["family"][] = [];

const favouritesPreference = {
  key: "draftroom.font-favourites.v1",
  codec: Schema.fromJsonString(Schema.Array(Typography.fields.family)),
  defaultValue: emptyFavourites,
  readWarning: "Could not read favourite fonts.",
  saveWarning: "Could not save favourite fonts.",
};

/** Browser-persisted favourite font families (never stored in the design document). */
export function useFontFavourites() {
  const { value: favourites, update } = useLocalPreference(favouritesPreference);

  function isFavourite(family: Typography["family"]): boolean {
    return favourites.includes(family);
  }

  function toggleFavourite(family: Typography["family"]): void {
    const next = favourites.includes(family)
      ? favourites.filter((item) => item !== family)
      : [...favourites, family];

    update(next);
  }

  return { favourites, isFavourite, toggleFavourite };
}
