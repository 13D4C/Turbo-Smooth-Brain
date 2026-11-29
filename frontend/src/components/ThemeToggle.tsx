import { createEffect, createSignal, onCleanup, onMount } from "solid-js";
import { applyTheme, savedTheme, systemTheme, themeStorageKey } from "../theme";
import { Icon } from "./Icons";
import { Button } from "./ui/button";

export function ThemeToggle() {
  const preference = savedTheme();
  const [theme, setTheme] = createSignal(preference ?? systemTheme());
  let followsSystem = preference === null;

  createEffect(() => applyTheme(theme()));
  onMount(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const systemChanged = () => { if (followsSystem) setTheme(systemTheme()); };
    const storageChanged = (event: StorageEvent) => {
      if (event.key !== themeStorageKey && event.key !== null) return;
      const preference = savedTheme();
      followsSystem = preference === null;
      setTheme(preference ?? systemTheme());
    };
    media.addEventListener("change", systemChanged);
    window.addEventListener("storage", storageChanged);
    onCleanup(() => {
      media.removeEventListener("change", systemChanged);
      window.removeEventListener("storage", storageChanged);
    });
  });

  function toggle() {
    const next = theme() === "dark" ? "light" : "dark";
    followsSystem = false;
    setTheme(next);
    try { localStorage.setItem(themeStorageKey, next); } catch {                                      }
  }

  return <Button variant="ghost" size="icon" class="theme-toggle" aria-label="โหมดมืด" aria-pressed={theme() === "dark"} title={theme() === "dark" ? "เปลี่ยนเป็นโหมดสว่าง" : "เปลี่ยนเป็นโหมดมืด"} onClick={toggle}>
    <Icon name={theme() === "dark" ? "sun" : "moon"} size={20} />
  </Button>;
}
