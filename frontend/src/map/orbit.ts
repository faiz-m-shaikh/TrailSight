/** Turning, tilting and zooming around a point that moves, by mouse, touch or keyboard. */

const [TURN_PER_PX, TILT_PER_PX] = [0.32, 0.22];
const [WHEEL_ZOOM, PINCH_ZOOM] = [0.0022, 0.012];
const LINE_PX = 18;
const [KEY_TURN, KEY_ZOOM] = [20, 0.4];

export interface Turn {
  bearing?: number;
  pitch?: number;
  zoom?: number;
}

/** Reports changes until the returned function is called. */
export function listenForTurns(element: HTMLElement, onTurn: (turn: Turn) => void): () => void {
  const fingers = new Map<number, { x: number; y: number }>();
  const spread = () => {
    const [a, b] = [...fingers.values()];
    return { width: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x) };
  };
  const down = (event: PointerEvent) => {
    element.setPointerCapture(event.pointerId);
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  };
  const move = (event: PointerEvent) => {
    const before = fingers.get(event.pointerId);
    if (!before) return;
    const now = { x: event.clientX, y: event.clientY };
    if (fingers.size === 2) {
      const from = spread();
      fingers.set(event.pointerId, now);
      const to = spread();
      const turned = ((to.angle - from.angle) * 180) / Math.PI;
      onTurn({
        zoom: Math.log2(to.width / from.width) || 0,
        // Past half a circle the angle starts again from the other side.
        bearing: Math.abs(turned) < 90 ? -turned : 0,
      });
      return;
    }
    fingers.set(event.pointerId, now);
    if (fingers.size > 2) return;
    onTurn({ bearing: (now.x - before.x) * TURN_PER_PX, pitch: (before.y - now.y) * TILT_PER_PX });
  };
  const up = (event: PointerEvent) => fingers.delete(event.pointerId);
  const wheel = (event: WheelEvent) => {
    event.preventDefault();
    const pixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * LINE_PX : event.deltaY; // prettier-ignore
    // Browsers report a pinch on a trackpad as a wheel with the control key.
    onTurn({ zoom: -pixels * (event.ctrlKey ? PINCH_ZOOM : WHEEL_ZOOM) });
  };
  const key = (event: KeyboardEvent) => {
    const turns: Record<string, Turn> = {
      ArrowLeft: { bearing: -KEY_TURN }, ArrowRight: { bearing: KEY_TURN },
      ArrowUp: { pitch: KEY_TURN / 2 }, ArrowDown: { pitch: -KEY_TURN / 2 },
      "+": { zoom: KEY_ZOOM }, "=": { zoom: KEY_ZOOM }, "-": { zoom: -KEY_ZOOM },
    }; // prettier-ignore
    const turn = turns[event.key];
    if (!turn) return;
    event.preventDefault();
    onTurn(turn);
  };
  element.addEventListener("pointerdown", down);
  element.addEventListener("pointermove", move);
  element.addEventListener("pointerup", up);
  element.addEventListener("pointercancel", up);
  element.addEventListener("wheel", wheel, { passive: false });
  addEventListener("keydown", key);
  return () => {
    element.removeEventListener("pointerdown", down);
    element.removeEventListener("pointermove", move);
    element.removeEventListener("pointerup", up);
    element.removeEventListener("pointercancel", up);
    element.removeEventListener("wheel", wheel);
    removeEventListener("keydown", key);
  };
}
