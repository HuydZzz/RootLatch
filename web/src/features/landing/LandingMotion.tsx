"use client";

import "lenis/dist/lenis.css";
import Lenis from "lenis";
import { useEffect } from "react";

/**
 * The landing page's motion that needs a script, on screens with a mouse and
 * never with motion reduced: smooth scrolling (Lenis), the light that follows
 * the pointer over the cards marked data-glare, and the showcase, marked
 * data-depth, whose pieces lean with the pointer. The script only says where
 * the pointer is; the page's CSS draws the rest. Without it nothing is missing:
 * the page just stands still.
 */
export function LandingMotion() {
  useEffect(() => {
    const mouse = window.matchMedia("(hover: hover) and (pointer: fine)");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const enabled = () => mouse.matches && !reduce.matches;

    let lenis: Lenis | null = null;
    let pointer: { x: number; y: number } | null = null;
    let glare: HTMLElement | null = null;
    let depth: HTMLElement | null = null;
    let frame = 0;

    // The card under the pointer lights up where the pointer is.
    const light = (card: HTMLElement | null, x: number, y: number) => {
      if (card !== glare) {
        glare?.removeAttribute("data-glare-on");
        card?.setAttribute("data-glare-on", "");
        glare = card;
      }
      if (card === null) return;
      const box = card.getBoundingClientRect();
      card.style.setProperty("--tilt-gx", `${Math.round(x - box.left)}px`);
      card.style.setProperty("--tilt-gy", `${Math.round(y - box.top)}px`);
    };

    // Where the pointer is over the showcase, from -1 to 1 each way from its
    // middle; back to 0 once it leaves.
    const lean = (figure: HTMLElement | null, x: number, y: number) => {
      if (figure !== depth) {
        depth?.style.setProperty("--px", "0");
        depth?.style.setProperty("--py", "0");
        depth = figure;
      }
      if (figure === null) return;
      const box = figure.getBoundingClientRect();
      const share = (offset: number, size: number) => Math.max(-1, Math.min(1, (offset / size) * 2 - 1)).toFixed(3);
      figure.style.setProperty("--px", share(x - box.left, box.width));
      figure.style.setProperty("--py", share(y - box.top, box.height));
    };

    // Once a frame at most: what lies under the pointer, which changes as the
    // page scrolls under a pointer that stays still too.
    const update = () => {
      frame = 0;
      const target = pointer !== null && enabled() ? document.elementFromPoint(pointer.x, pointer.y) : null;
      const { x, y } = pointer ?? { x: 0, y: 0 };
      light(target?.closest<HTMLElement>("[data-glare]") ?? null, x, y);
      lean(target?.closest<HTMLElement>("[data-depth]") ?? null, x, y);
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(update);
    };

    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      pointer = { x: event.clientX, y: event.clientY };
      schedule();
    };
    // The pointer left the window.
    const onOut = (event: PointerEvent) => {
      if (event.relatedTarget !== null) return;
      pointer = null;
      schedule();
    };

    // Smooth scrolling for a mouse wheel or a trackpad; touch scrolls natively.
    const toggle = () => {
      if (enabled() && lenis === null) {
        lenis = new Lenis({ autoRaf: true, anchors: true, stopInertiaOnNavigate: true });
      } else if (!enabled() && lenis !== null) {
        lenis.destroy();
        lenis = null;
      }
      schedule();
    };

    toggle();
    document.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerout", onOut, { passive: true });
    window.addEventListener("scroll", schedule, { passive: true });
    mouse.addEventListener("change", toggle);
    reduce.addEventListener("change", toggle);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerout", onOut);
      window.removeEventListener("scroll", schedule);
      mouse.removeEventListener("change", toggle);
      reduce.removeEventListener("change", toggle);
      lenis?.destroy();
      light(null, 0, 0);
      lean(null, 0, 0);
    };
  }, []);

  return null;
}
