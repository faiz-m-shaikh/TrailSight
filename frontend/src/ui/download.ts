import { gpxFileName } from "@/core/gpx";
import { useApp } from "@/state/app";

export function downloadGpx(name: string, text: string): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "application/gpx+xml" }));
  link.download = gpxFileName(name);
  link.click();
  URL.revokeObjectURL(link.href);
  useApp.getState().notify(`Saved ${link.download}`);
}
