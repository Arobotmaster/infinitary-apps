import { type RefObject, useLayoutEffect, useRef, useState } from "react";

/**
 * `value` as it was drawn when a pointer press began inside `root`, until
 * that press is released; otherwise `value` itself. A value that arrives on
 * its own, such as the app's answer to what was typed, can grow the layout
 * and move the control under the pointer between the press and its release:
 * the release then lands beside it and no click reaches it. The browser has
 * already chosen the release's target when the window's `pointerup` listener
 * runs, so the newer value is drawn from there and the click still lands.
 *
 * The press is heard in the window's capture phase, before any listener
 * whose state change could make React commit the newer value first.
 */
export function useHeldUnderPress<T>(value: T, root: RefObject<HTMLElement | null>): T {
  const [held, setHeld] = useState<{ value: T } | null>(null);
  const shown = held ? held.value : value;
  const drawn = useRef(shown);
  useLayoutEffect(() => {
    drawn.current = shown;
  });
  useLayoutEffect(() => {
    let release: (() => void) | undefined;
    const letGo = () => {
      if (!release) return;
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      window.removeEventListener("blur", release);
      release = undefined;
    };
    const press = (event: PointerEvent) => {
      if (release || !(event.target instanceof Node) || !root.current?.contains(event.target))
        return;
      setHeld({ value: drawn.current });
      release = () => {
        letGo();
        setHeld(null);
      };
      window.addEventListener("pointerup", release, true);
      window.addEventListener("pointercancel", release, true);
      window.addEventListener("blur", release);
    };
    window.addEventListener("pointerdown", press, true);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      letGo();
    };
  }, [root]);
  return shown;
}
