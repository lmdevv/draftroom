import { cutout, imagePack, type Model, type Generation } from "./openrouter-protocol.ts";

/** Display names stay independent of upstream marketing descriptions. */
export const modelNames = {
  [imagePack[0]]: "GPT Image Flare",
  [imagePack[1]]: "Nano Banana 3",
  [imagePack[2]]: "Grok Imagine 2",
  [imagePack[3]]: "Seedream 4.5",
  "openai/gpt-image-2.6-sunburst": "GPT Image Sunburst",
  "black-forest-labs/flux.2-pro": "FLUX.2 Pro",
  "recraft/recraft-v4.1": "Recraft 4.1",
  "google/gemini-3-pro-image": "Gemini 3 Pro Image",
  "recraft/recraft-v4.1-vector": "Recraft Vector",
  "recraft/recraft-v4.1-pro-vector": "Recraft Pro Vector",
  [cutout]: "Recraft",
} satisfies Record<Model, string>;

type Choice = {
  readonly label: string;
  readonly models: readonly Model[];
  readonly hint: string;
  readonly format: Generation["format"];
};

function single(model: Model, hint: string): Choice {
  return {
    label: modelNames[model],
    models: [model],
    hint,
    format: model.endsWith("-vector") ? "svg" : "png",
  };
}

/** Each option discloses its purpose and the number of requests it sends. */
export const choices = {
  image: [
    {
      label: "Compare 4 models",
      models: imagePack,
      format: "png",
      hint: "Four paid requests · Flare, Nano Banana, Grok and Seedream",
    },
    single(imagePack[0], "For quick drafts and image edits"),
    single("openai/gpt-image-2.6-sunburst", "Highest quality for detailed compositions"),
    {
      label: "Flare · Animated GIF",
      models: [imagePack[0]],
      format: "gif",
      hint: "Create a short looping GIF",
    },
    single(imagePack[1], "Reimagine a scene using a visual reference"),
    single(imagePack[2], "Explore expressive variations"),
    single(imagePack[3], "Try detailed scenes and illustrations"),
    single("black-forest-labs/flux.2-pro", "Compose realistic lighting and materials"),
    single("recraft/recraft-v4.1", "Design a graphic or branded illustration"),
    single("google/gemini-3-pro-image", "Combine graphics and lettering"),
  ],
  svg: [
    single("recraft/recraft-v4.1-vector", "Create editable icons and illustrations"),
    single("recraft/recraft-v4.1-pro-vector", "Create more detailed vector compositions"),
  ],
} as const satisfies Record<string, readonly Choice[]>;
