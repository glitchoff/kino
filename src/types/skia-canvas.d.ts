declare module "skia-canvas" {
  export class Canvas {
    constructor(width: number, height: number);
    width: number;
    height: number;
    getContext(kind: "2d"): any;
    toBufferSync(format?: string): any;
  }
  export const FontLibrary: {
    use(fonts: Record<string, string | string[]>): any;
    has(family: string): boolean;
  };
  export function loadImage(src: string): Promise<any>;
}
