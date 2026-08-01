import { useApp } from "@/state/app";
import { useTour } from "@/state/tour";
import { sheetHeight } from "@/ui/Sheet";

const PANEL_WIDTH = 432;
/** With the panel pulled all the way up, the map keeps the centre it had. */
const MOST_COVERED = 0.52;

/** Pixels of the map that lie under the panel. */
export function panelRoom(): { left: number; bottom: number } {
  if (useTour.getState().tour) return { left: 0, bottom: 0 };
  if (matchMedia("(width >= 48rem)").matches) return { left: PANEL_WIDTH, bottom: 0 };
  const height = sheetHeight(useApp.getState().sheet, innerHeight);
  return { left: 0, bottom: Math.min(height, innerHeight * MOST_COVERED) };
}
