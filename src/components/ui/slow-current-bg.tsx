"use client";

import { useEffect, useRef } from "react";
import { SlowCurrent } from "@/lib/slow-current";

/** Seed chosen in art/slow-current-explorer.html. The same seed always draws the same artwork. */
export const HERO_SEED = 12345;

const REFERENCE_AREA = 1440 * 900;
const LINES_AT_REFERENCE = 5200;
/** How far the field drifts with the page as you scroll (0 = pinned, 1 = scrolls with content). */
const SCROLL_PARALLAX = 0.3;
/** Share of the outstanding scroll drift applied each frame (lower = longer, softer glide). */
const DRIFT_EASE = 0.14;

type Props = {
  seed?: number;
  /** Element the field quiets behind so its text stays readable (e.g. the hero headline). */
  calmSelector?: string;
  /** While this element is on screen the field is at full strength; elsewhere it dims behind content. */
  focusSelector?: string;
  /** Opacity of the field outside the focus element. */
  dimOpacity?: number;
};

/**
 * Site-wide "Slow Current" flow field: one fixed, viewport-sized canvas behind the
 * whole page. Bends away from the cursor, drifts gently on scroll, and renders a
 * single still frame for prefers-reduced-motion.
 */
export function SlowCurrentBackground({
  seed = HERO_SEED,
  calmSelector,
  focusSelector,
  dimOpacity = 0.35,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const field = new SlowCurrent({
      seed,
      speed: 0.75,
      trail: 30,
      turbulence: 0.85,
      cursorRadius: 170,
      repel: 0.9,
      lineWidth: 0.75,
      opacity: 0.95,
      background: null, // transparent: the page's own background shows through
      sand: "#e6dccb",
      accent: "#9c968a",
    });

    let width = 0;
    let height = 0;
    let frame = 0;

    // Layout is read only when something can have moved (build, resize, element resize), never
    // per frame: the calm box and focus section are cached in document space and offset by scrollY.
    const calmEl = calmSelector ? document.querySelector<HTMLElement>(calmSelector) : null;
    const focusEl = focusSelector ? document.querySelector<HTMLElement>(focusSelector) : null;
    const calmBox = { cx: 0, cy: 0, hw: 0, hh: 0 };
    const focusBox = { top: 0, height: 0 };
    const measure = () => {
      const sy = window.scrollY;
      if (calmEl) {
        const r = calmEl.getBoundingClientRect();
        calmBox.cx = r.left + r.width / 2;
        calmBox.cy = r.top + sy + r.height / 2;
        calmBox.hw = r.width / 2;
        calmBox.hh = r.height / 2;
      }
      if (focusEl) {
        const r = focusEl.getBoundingClientRect();
        focusBox.top = r.top + sy;
        focusBox.height = r.height;
      }
    };

    // Quiet the field behind the calm element as it scrolls through the viewport.
    const updateCalm = (scrollY: number) => {
      if (!calmEl || !width || !height) return;
      field.set({
        calm: {
          x: calmBox.cx / width,
          y: (calmBox.cy - scrollY) / height,
          rx: (calmBox.hw + 12) / width,
          ry: (calmBox.hh + 12) / height,
          pad: Math.min(120, width * 0.18),
          strength: 0.9,
        },
      });
    };

    // Full strength over the focus section, easing continuously to dimOpacity as it scrolls away.
    // It glides toward that target (like the drift) so wheel notches never step the brightness.
    let currentOpacity = -1;
    let appliedOpacity = -1;
    const updateOpacity = (scrollY: number, glide = true) => {
      if (!focusEl || !focusBox.height) return;
      const t = Math.min(1, Math.max(0, (scrollY - focusBox.top) / (focusBox.height * 0.8)));
      const eased = t * t * (3 - 2 * t);
      const target = 1 - eased * (1 - dimOpacity);
      currentOpacity =
        glide && currentOpacity >= 0 ? currentOpacity + (target - currentOpacity) * DRIFT_EASE : target;
      const opacity = Math.round(currentOpacity * 1000) / 1000;
      if (opacity !== appliedOpacity) {
        appliedOpacity = opacity;
        canvas.style.opacity = String(opacity);
      }
    };

    const build = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const scale = (width * height) / REFERENCE_AREA;
      const lines = Math.round(Math.min(7000, Math.max(1400, LINES_AT_REFERENCE * scale)));
      field.set({ lines });
      field.init(width, height);
      measure();
      updateCalm(window.scrollY);
      updateOpacity(window.scrollY, false);
      field.render(ctx);
    };

    // Scroll drift is eased rather than applied raw: a wheel notch becomes a short glide
    // instead of every line jumping at once.
    let lastScroll = window.scrollY;
    let pendingDrift = 0;
    const applyScroll = (scrollY: number) => {
      const dy = scrollY - lastScroll;
      lastScroll = scrollY;
      // Big jumps (anchor links) would just teleport every line; let them flow instead.
      if (Math.abs(dy) < height) pendingDrift += -dy * SCROLL_PARALLAX;
      if (Math.abs(pendingDrift) < 0.05) {
        pendingDrift = 0;
        return;
      }
      const take = pendingDrift * DRIFT_EASE;
      pendingDrift -= take;
      field.shift(0, take);
    };

    const loop = () => {
      frame = requestAnimationFrame(loop);
      const scrollY = window.scrollY;
      applyScroll(scrollY);
      updateCalm(scrollY);
      updateOpacity(scrollY);
      field.step();
      field.render(ctx);
    };

    build();
    if (!reducedMotion) frame = requestAnimationFrame(loop);

    // Rebuild on real size changes only: the mobile URL bar's height jitter is ignored.
    let resizeTimer = 0;
    const onResize = () => {
      measure();
      if (window.innerWidth === width && Math.abs(window.innerHeight - height) < 120) return;
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(build, 150);
    };
    window.addEventListener("resize", onResize);

    // Content above can grow (fonts, images, the headline's intro animation): re-measure then.
    const contentObserver = new ResizeObserver(measure);
    contentObserver.observe(document.body);
    if (calmEl) contentObserver.observe(calmEl);

    // Reduced motion: no animation, but keep the still frame's calm zone and fade in step with scroll.
    const onScrollStill = () => {
      updateCalm(window.scrollY);
      updateOpacity(window.scrollY, false);
      field.render(ctx);
    };
    if (reducedMotion) window.addEventListener("scroll", onScrollStill, { passive: true });

    const onPointerMove = (e: PointerEvent) => field.pointerMove(e.clientX, e.clientY);
    const onPointerLeave = () => field.pointerLeave();
    // Touch has no hover: release the parting when the finger lifts.
    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") onPointerLeave();
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerup", onPointerUp);
    document.documentElement.addEventListener("pointerleave", onPointerLeave);

    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(resizeTimer);
      contentObserver.disconnect();
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScrollStill);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      document.documentElement.removeEventListener("pointerleave", onPointerLeave);
    };
  }, [seed, calmSelector, focusSelector, dimOpacity]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 h-full w-full"
    />
  );
}
