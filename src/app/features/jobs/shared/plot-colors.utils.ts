import { Color } from "molstar/lib/mol-util/color/color";
import {
  buildChainSegments,
  type ChainSegment,
  type ResidueRef,
} from "./prediction-results.utils";

export const SELECTION_INK = "#eb6834";
export const SELECTION_LINE = 1.5;
export const SELECTION_OPACITY = 0.22;
const BLACK = Color(0x000000);
const WHITE = Color(0xffffff);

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
    return { ...segment, color, ink: contrastInk(Color.fromHexStyle(color)) };
  });
}

export function hexToRgb(hex: string): [number, number, number] {
  return Color.toRgb(Color.fromHexStyle(hex));
}

export function contrastInk(color: Color): string {
  return Color.contrast(color, BLACK) > Color.contrast(color, WHITE)
    ? "#000"
    : "#fff";
}
