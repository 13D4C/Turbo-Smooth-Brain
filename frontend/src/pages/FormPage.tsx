import { onMount, type JSX } from "solid-js";
import { Icon, type IconName } from "../components/Icons";

export function FormPage(props: {
  icon: IconName;
  eyebrow: string;
  title: string;
  description: string;
  onBack: () => void;
  children: JSX.Element;
}) {
  let heading!: HTMLHeadingElement;
  onMount(() => heading.focus({ preventScroll: true }));

  return <main class="flex w-full flex-1 flex-col px-5 py-8 sm:py-12">
    <div class="mx-auto w-full max-w-lg">
      <a href="/" class="mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-primary" onClick={e => { e.preventDefault(); props.onBack(); }}>
        <Icon name="arrowLeft" size={17} />กลับหน้าหลัก
      </a>
      <section class="rounded-3xl border bg-card p-6 shadow-sm sm:p-10" aria-labelledby="form-title">
        <div class="mb-6 flex items-center gap-3"><div class="icon-tile blue"><Icon name={props.icon} size={24} /></div><span class="eyebrow">{props.eyebrow}</span></div>
        <h1 id="form-title" ref={heading} tabindex={-1} class="text-2xl font-semibold outline-none sm:text-3xl">{props.title}</h1>
        <p class="mt-3 text-sm leading-7 text-muted-foreground">{props.description}</p>
        {props.children}
      </section>
      <p class="mt-6 text-center text-xs leading-6 text-muted-foreground">Turbo Smooth Brain · สร้างมาเพื่อใช้เวลากับเพื่อน</p>
    </div>
  </main>;
}
