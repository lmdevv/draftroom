import { createContext } from "react";

/**
 * Pixels per layer unit for small pictures of layers.
 *
 * Shaders inside such a picture draw their first frame at this size and never play. On the canvas
 * the value is undefined.
 */
export const StillPixelRatio = createContext<number | undefined>(undefined);
