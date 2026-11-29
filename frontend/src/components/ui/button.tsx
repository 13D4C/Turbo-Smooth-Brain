import { splitProps, type JSX } from "solid-js";

type Props = JSX.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "default" | "outline" | "ghost" | "destructive" | "secondary"; size?: "default" | "sm" | "icon" };
const variants = {
  default: "bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm",
  outline: "border border-input bg-background hover:bg-secondary",
  ghost: "hover:bg-secondary text-muted-foreground hover:text-foreground",
  destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
  secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
};
export function Button(props: Props) {
  const [local, rest] = splitProps(props, ["class", "variant", "size", "children"]);
  return <button type="button" {...rest} class={`inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-[color,background-color,border-color,box-shadow,transform] duration-200 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 ${variants[local.variant || "default"]} ${local.size === "icon" ? "h-10 w-10" : local.size === "sm" ? "h-9 px-4" : "h-11 px-6"} ${local.class || ""}`}>{local.children}</button>;
}
