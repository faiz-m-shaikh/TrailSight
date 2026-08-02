import { useEffect, useEffectEvent, type RefObject } from "react";

/** Closes something open when a press lands outside of it, or on Escape. */
export function useDismiss(
  box: RefObject<HTMLElement | null>,
  isOpen: boolean,
  close: () => void,
): void {
  const onClose = useEffectEvent(close);
  useEffect(() => {
    if (!isOpen) return;
    const leave = (event: PointerEvent) =>
      !box.current?.contains(event.target as Node) && onClose();
    const escape = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    addEventListener("pointerdown", leave);
    addEventListener("keydown", escape);
    return () => {
      removeEventListener("pointerdown", leave);
      removeEventListener("keydown", escape);
    };
  }, [box, isOpen]);
}
