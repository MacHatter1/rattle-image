export interface Size {
  width: number;
  height: number;
}
export interface Crop extends Size {
  left: number;
  top: number;
}
export interface Image extends Size {
  data: Uint8Array | Uint8ClampedArray;
}
export interface Result extends Image {
  data: Uint8ClampedArray;
}
export type Effect =
  | 'none' | 'duotone' | 'mono' | 'invert'
  | 'threshold' | 'poster' | 'solarize' | 'dither';
export interface Settings {
  effect: Effect;
  strength: number;
  brightness: number;
  cutoff: number;
  shadow: string;
  highlight: string;
}
export interface Options extends Partial<Settings> {
  crop?: Crop;
  size?: {width: number; height?: number} | {width?: number; height: number};
}
export interface Plan extends Size {
  mode: number;
  weight: number;
  brightness: number;
  cutoff: number;
  shadow: [number, number, number];
  highlight: [number, number, number];
  crop: Crop;
}
export const limits: Readonly<{side: number; pixels: number}>;
export const effects: readonly Effect[];
export const defaults: Readonly<Settings>;
export function plan(image: Image, options?: Options): Plan;
export function transform(image: Image, options?: Options): Result;
export function transformAsync(image: Image, options?: Options, signal?: AbortSignal): Promise<Result>;
export function histogram(image: Image): Uint32Array;

export interface PixelTrace {
  x: number;
  y: number;
  sourceX: number;
  sourceY: number;
  input: [number, number, number, number];
  adjusted: [number, number, number];
  luma: number;
  target: [number, number, number];
  weight: number;
  output: [number, number, number, number];
}
export function trace(image: Image, options: Options, x: number, y: number): PixelTrace;
