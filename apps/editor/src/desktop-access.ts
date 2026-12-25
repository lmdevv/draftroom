import { Redacted, Schema } from "effect";

const validKey = Schema.is(Schema.String.check(Schema.isUUID()));

/** A loopback URL by itself never enables filesystem access. */
export const desktopKey =
  "document" in globalThis &&
  document.querySelector('meta[name="draftroom-desktop"]') &&
  location.hostname === "127.0.0.1" &&
  location.protocol === "http:" &&
  validKey(location.hash.slice(1))
    ? Redacted.make(location.hash.slice(1))
    : undefined;
