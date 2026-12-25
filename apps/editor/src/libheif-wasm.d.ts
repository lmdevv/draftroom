declare module "libheif-js/libheif-wasm/libheif-bundle.mjs" {
  interface HeifDisplayTarget {
    readonly data: Uint8ClampedArray;
    readonly width: number;
    readonly height: number;
  }

  interface HeifDecodedImage {
    get_width(): number;
    get_height(): number;
    is_primary(): boolean;
    free(): void;
    display(
      target: HeifDisplayTarget,
      callback: (displayData: HeifDisplayTarget | null) => void,
    ): void;
  }

  interface HeifDecoderInstance {
    decode(bytes: Uint8Array): readonly HeifDecodedImage[];
  }

  interface LibheifModule {
    readonly HeifDecoder: new () => HeifDecoderInstance;
  }

  function createLibheif(): LibheifModule;

  export default createLibheif;
}
