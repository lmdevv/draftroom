/** Keep a readable, stable CSS property even when the token is renamed. */
export function tokenId(name: string) {
  const slug =
    name
      .toLowerCase()
      .match(/[a-z0-9]+/g)
      ?.join("-") ?? "token";

  return slug + "-" + crypto.randomUUID().slice(0, 8);
}
