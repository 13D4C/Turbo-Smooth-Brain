import { For, type JSX } from "solid-js";
const paths = {
  arrowLeft: () => <path d="m12 5-7 7 7 7M5 12h15"/>,
  sun: () => <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></>,
  moon: () => <path d="M20.5 14A8.5 8.5 0 0 1 10 3.5 8.5 8.5 0 1 0 20.5 14Z"/>,
  image: () => <><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 5-5 4 4 4-6 5 7"/></>,
  comment: () => <path d="M21 11a8 8 0 0 1-8 8H7l-5 3 2-6a8 8 0 0 1-1-5 9 9 0 0 1 18 0Z"/>,
  send: () => <><path d="m22 2-7 20-4-9-9-4L22 2Zm0 0L11 13"/></>,
  expand: () => <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>,
  refresh: () => <><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 6a8 8 0 0 1 13 2l1 4M4 12l1 4a8 8 0 0 0 13 2"/></>,
  search: () => <><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/></>,
  plus: () => <path d="M12 5v14M5 12h14"/>,
  users: () => <><circle cx="9" cy="8" r="3"/><path d="M3 21v-2a6 6 0 0 1 12 0v2M17 5a3 3 0 0 1 0 6m3 10v-2a6 6 0 0 0-3-5"/></>,
  clock: () => <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  trophy: () => <><path d="M8 3h8v6a4 4 0 0 1-8 0V3Zm0 2H4v3a4 4 0 0 0 4 4m8-7h4v3a4 4 0 0 1-4 4M12 13v7m-4 1h8"/></>,
  flag: () => <><path d="M5 21V3m0 1c5-4 9 4 14 0v10c-5 4-9-4-14 0"/></>,
  check: () => <path d="m5 12 4 4L19 6"/>,
  close: () => <path d="m6 6 12 12M6 18 18 6"/>,
  copy: () => <><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/></>,
  shuffle: () => <><path d="m3 4 17 16m-5 0h5v-5M3 20l6-6m5-5 6-5m-5 0h5v5"/></>,
  history: () => <><path d="M3 11a9 9 0 1 1 2 7M3 4v7h7M12 7v5l3 2"/></>,
  sparkle: () => <><path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z"/></>,
  logout: () => <><path d="M9 4H4v16h5m5-13 5 5-5 5M8 12h12"/></>,
  lock: () => <><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V6a4 4 0 0 1 8 0v4m-4 4v3"/></>,
  info: () => <><circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/></>,
  crown: () => <><path d="m3 6 5 5 4-7 4 7 5-5-2 13H5L3 6Zm3 16h12"/></>,
} satisfies Record<string, () => JSX.Element>;
export type IconName = keyof typeof paths;
export function Icon(props: { name: IconName; size?: number; class?: string }) {
  return <svg width={props.size || 20} height={props.size || 20} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">{paths[props.name]()}</svg>;
}
const brainFolds = [
  "M48 42c13-4 23 8 14 19",
  "M116 44c-14-4-25 7-17 18",
  "M32 64c12-4 19 3 19 13",
  "M128 86c-12-1-20-11-16-21",
  "M47 105c-2-15 8-24 20-19",
  "M94 111c10-7 10-17 3-23",
  "M81 29v29",
  "M38 90c4 1 7 4 8 8",
  "M105 32c-7 1-11 5-12 11",
  "M63 29c6 3 8 6 9 11",
  "M117 102c-5 0-9 3-10 8",
];

export function Brain(props: { class?: string; folds?: number; tone?: "blue" | "gold" | "silver" | "bronze"; label?: string }) {
  const folds = () => Math.min(brainFolds.length, Math.max(0, Math.floor(props.folds ?? 7)));
  const outline = () => folds() === 0
    ? "M30 66C27 37 49 22 80 25c30-8 53 14 51 44 10 26-12 49-36 44-14 12-48 9-52-9C24 101 19 81 30 66Z"
    : folds() <= 2
      ? "M39 47C35 22 67 15 81 28c17-17 43-3 39 20 21 7 24 35 8 47 0 21-24 30-37 18-17 14-45 7-46-11-23-1-30-33-13-44Z"
      : "M45 37c-2-22 31-33 37-12 12-20 41-6 35 16 21 1 29 35 12 47 5 21-21 38-36 25-13 17-44 13-45-6C20 110 14 77 30 63c-9-12 0-26 15-26Z";

  return <svg class={`brain brain-${props.tone || "blue"} ${props.class || ""}`} width="160" height="150" viewBox="0 0 160 150" fill="none" role={props.label ? "img" : undefined} aria-label={props.label} aria-hidden={props.label ? undefined : true}>
    <ellipse cx="81" cy="135" rx="42" ry="7" class="brain-shadow" />
    <path d={outline()} class="brain-outline" stroke-width="3" />
    <path d="M45 56c0-12 11-20 23-20" class="brain-shine" stroke-width="5" stroke-linecap="round" />
    <g class="brain-folds" stroke-width="3" stroke-linecap="round"><For each={brainFolds.slice(0, folds())}>{path => <path d={path} />}</For></g>
    <g class="brain-face"><circle cx="62" cy="76" r="3.5"/><circle cx="99" cy="76" r="3.5"/><path d="M74 91c4 4 9 4 13 0" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></g>
    <path d="m126 23 5-11m10 20 11-3M19 29 8 22" class="brain-sparkles" stroke-width="4" stroke-linecap="round" />
    <path d="m124 116 8 6M37 116l-8 7" class="brain-folds" stroke-width="3" stroke-linecap="round" />
  </svg>;
}
