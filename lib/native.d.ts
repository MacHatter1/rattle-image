import type { Image, Options } from './index';
export const defaultPipe: string;
export function encodeFrame(image: Image, options?: Options): Uint8Array;
export function transformNative(image: Image, options?: Options, pipe?: string): Image;
export function assertEqual(native: Image, reference: Image): void;
