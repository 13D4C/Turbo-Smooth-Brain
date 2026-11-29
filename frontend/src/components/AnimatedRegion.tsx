import { createEffect, onCleanup, type JSX } from "solid-js";

export function AnimatedRegion(props: { animationKey: string; class?: string; children: JSX.Element }) {
  let region!: HTMLDivElement;

  createEffect(() => {
    props.animationKey;
    if (!region?.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const animation = region.animate([
      { opacity: 0, transform: "translateY(8px)" },
      { opacity: 1, transform: "translateY(0)" },
    ], { duration: 260, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" });
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const stop = () => { if (media.matches) animation.cancel(); };
    media.addEventListener("change", stop);
    onCleanup(() => { animation.cancel(); media.removeEventListener("change", stop); });
  });

  return <div ref={region} class={props.class}>{props.children}</div>;
}
