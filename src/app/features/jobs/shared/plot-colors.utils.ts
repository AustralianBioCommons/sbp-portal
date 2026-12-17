import {
  buildChainSegments,
  type ChainSegment,
  type ResidueRef,
} from "./prediction-results.utils";

export const SELECTION_INK = "#eb6834";
export const SELECTION_LINE = 1.5;
export const SELECTION_OPACITY = 0.22;

export interface ChainBand extends ChainSegment {
  color: string;
  ink: string;
}

export function chainBands(
  residues: readonly ResidueRef[],
  colors: ReadonlyMap<string, string>
): ChainBand[] {
  return buildChainSegments(residues).map((segment) => {
    const color = colors.get(segment.chain) ?? "#e5e7eb";
    return { ...segment, color, ink: contrastInk(...hexToRgb(color)) };
  });
}

export function hexToRgb(hex: string): [number, number, number] {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function contrastInk(r: number, g: number, b: number): string {
  const linear = (byte: number) => {
    const channel = byte / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  return luminance > 0.179 ? "#000" : "#fff";
}
