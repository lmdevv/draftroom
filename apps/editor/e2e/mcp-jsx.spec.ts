import { LayerId, newLayer } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { Schema } from "effect";
import { button, enable, invoke } from "./mcp-client.ts";

const ticket = `<article layer-name="Ticket" style={{
  display: "flex", flexDirection: "column", width: 360, height: 220,
  padding: 20, gap: 12, backgroundColor: "#fff1cf", color: "#213442"
}}>
  <p layer-name="Carrier" style={{width:320,height:24,fontSize:15,fontWeight:750}}>PARCEL  /  {9}</p>
  <section layer-name="Route" style={{display:"flex",width:320,height:98,padding:18,gap:16,alignItems:"center",backgroundColor:"#213442",borderRadius:12}}>
    <div layer-name="Sun" style={{width:48,height:48,borderRadius:"50%",backgroundColor:"#ff835e"}} />
    <p layer-name="Stop" style={{flex:1,height:38,fontSize:28,fontWeight:700,color:"#ffffff"}}>Pier &amp; Bay</p>
  </section>
  <p layer-name="Status" style={{width:320,height:24,fontSize:15}}>{"Pickup <A> & B"}</p>
</article>`;

const nextRoute = `<section layer-name="Express" style={{display:"flex",width:320,height:98,padding:18,gap:16,alignItems:"center",backgroundColor:"#a93629",borderRadius:12}}>
  <p layer-name="Terminal" style={{flex:1,height:38,fontSize:28,fontWeight:700,color:"#ffffff"}}>North Pier</p>
  <div layer-name="Signal" style={{width:48,height:48,borderRadius:10,backgroundColor:"#ffbe8d"}} />
</section>`;

const readJsx = Schema.decodeUnknownSync(Schema.Struct({ jsx: Schema.NonEmptyString }));

const changes = Schema.decodeUnknownSync(
  Schema.Struct({
    nodes: Schema.Array(Schema.Struct({ id: Schema.NonEmptyString })),
    measured: Schema.Literal(true),
  }),
);

function saved(page: Page) {
  return page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
}

async function openParcel(page: Page) {
  const frame = {
    ...newLayer(LayerId.make("parcel"), "Frame", { x: 0, y: 0, width: 360, height: 220 }),
    name: "Parcel",
    fill: "#213442",
  };

  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "parcel.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Parcel", layers: [frame] })),
  });
  await expect(button(page, "Parcel")).toBeVisible();
  const { client } = await enable(page, true);
  await page.keyboard.press("Escape");

  return client;
}

test("static JSX inserts a nested stack and replaces only its middle branch", async ({
  page,
}, info) => {
  const client = await openParcel(page);

  try {
    const before = await saved(page);

    const created = await invoke(client, "write_html", {
      format: "jsx",
      targetNodeId: "parcel",
      mode: "insert-children",
      html: ticket,
    });

    const [card, carrier, route, sun, stop, status] = changes(created).nodes;

    if (!card || !carrier || !route || !sun || !stop || !status)
      throw new Error("Incomplete ticket");

    expect(created).toMatchObject({
      nodes: [
        { parent: "parcel", name: "Ticket", geometry: { width: 360, height: 220 } },
        { parent: card.id, name: "Carrier", geometry: { x: 20, y: 20 } },
        { parent: card.id, name: "Route", geometry: { x: 20, y: 56 } },
        { parent: route.id, name: "Sun", geometry: { x: 18, y: 25 } },
        { parent: route.id, name: "Stop", geometry: { x: 82, width: 220 } },
        { parent: card.id, name: "Status", geometry: { x: 20, y: 166 } },
      ],
    });

    const plate = page.locator('[data-id="parcel"]');
    const footer = page.locator('[data-name="Status"]');
    await expect(footer).toHaveText("Pickup <A> & B");
    await expect(page.locator('[data-name="Stop"]')).toHaveText("Pier & Bay");
    await expect(page.locator('[data-name="Carrier"]')).toHaveText("PARCEL  /  9");
    const oldPosition = await footer.boundingBox();
    const first = await saved(page);
    await plate.screenshot({ path: info.outputPath("parcel-insert.png") });

    const updated = await invoke(client, "write_html", {
      format: "jsx",
      targetNodeId: route.id,
      mode: "replace",
      html: nextRoute,
    });

    const [express, terminal, signal] = changes(updated).nodes;

    if (!express || !terminal || !signal) throw new Error("Incomplete route");

    expect(updated).toMatchObject({
      nodes: [
        { parent: card.id, name: "Express", geometry: { x: 20, y: 56 } },
        { parent: express.id, name: "Terminal", geometry: { width: 220 } },
        { parent: express.id, name: "Signal", geometry: { x: 254 } },
      ],
      removed: expect.arrayContaining([route.id, sun.id, stop.id]),
    });

    expect(await invoke(client, "get_children", { nodeIds: [card.id, express.id] })).toMatchObject({
      nodes: [
        { id: card.id, children: [{ id: carrier.id }, { id: express.id }, { id: status.id }] },
        { id: express.id, children: [{ id: terminal.id }, { id: signal.id }] },
      ],
    });
    expect(await footer.boundingBox()).toEqual(oldPosition);
    await expect(page.locator('[data-name="Route"]')).toHaveCount(0);
    const last = await saved(page);
    const artwork = await plate.screenshot({ path: info.outputPath("parcel-replace.png") });
    const exported = readJsx(await invoke(client, "get_jsx", { nodeId: card.id }));
    await invoke(client, "write_html", {
      targetNodeId: card.id,
      mode: "replace",
      format: "jsx",
      html: exported.jsx,
    });
    const roundTrip = await plate.screenshot({ path: info.outputPath("parcel-roundtrip.png") });
    expect(roundTrip.equals(artwork)).toBe(true);
    await button(page, "Undo").click();
    await expect.poll(() => saved(page)).toBe(last);
    await button(page, "Undo").click();
    await expect.poll(() => saved(page)).toBe(first);
    await button(page, "Undo").click();
    await expect.poll(() => saved(page)).toBe(before);
    await button(page, "Redo").click();
    await button(page, "Redo").click();
    await expect.poll(() => saved(page)).toBe(last);
    await page.reload();
    await expect(page.locator('[data-name="Terminal"]')).toHaveText("North Pier");
    expect((await plate.screenshot()).equals(artwork)).toBe(true);
  } finally {
    await client.close();
  }
});

test("an invalid JSX branch cannot partially replace a selection or run expressions", async ({
  page,
}) => {
  const client = await openParcel(page);

  try {
    await button(page, "Parcel").click();
    const initial = await saved(page);
    const selection = await invoke(client, "get_selection");
    const target = { targetNodeId: "parcel", format: "jsx", mode: "replace" };

    const rejected = await client.callTool({
      name: "write_html",
      arguments: {
        ...target,
        html: '<><div layer-name="Partial" /><p>{document.title="Unexpected"}</p></>',
      },
    });

    expect(rejected.isError).toBe(true);
    expect(rejected.structuredContent).toMatchObject({ code: "InvalidJSX" });
    expect(await page.title()).not.toBe("Unexpected");
    expect(await saved(page)).toBe(initial);
    expect(await invoke(client, "get_selection")).toEqual(selection);
    await expect(page.getByRole("status", { name: "MCP editing Parcel" })).toHaveCount(0);

    const exported = readJsx(await invoke(client, "get_jsx", { nodeId: "parcel" }));

    const replaced = await invoke(client, "write_html", { ...target, html: exported.jsx });
    expect(replaced).toMatchObject({
      nodes: [{ name: "Parcel", geometry: { width: 360, height: 220 } }],
      removed: ["parcel"],
    });
    await button(page, "Undo").click();
    await expect.poll(() => saved(page)).toBe(initial);
    await button(page, "Undo").click();
    await expect(button(page, "Parcel")).toHaveCount(0);
  } finally {
    await client.close();
  }
});
