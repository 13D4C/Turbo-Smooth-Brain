import { Show, createEffect, createSignal } from "solid-js";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { FormPage } from "./FormPage";

export type Credentials = { username: string; password: string; name?: string };

export function AuthPage(props: {
  registering: boolean;
  busy: boolean;
  error: string;
  loginHref: string;
  registerHref: string;
  onNavigate: (path: string) => void;
  onBack: () => void;
  onSubmit: (credentials: Credentials) => void;
}) {
  const [username, setUsername] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [displayName, setDisplayName] = createSignal("");
  createEffect(() => { props.registering; setPassword(""); });
  const tabClass = (active: boolean) => `flex-1 border-b-2 px-2 py-3 text-center text-sm transition-colors ${active ? "border-primary font-medium text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`;

  return <FormPage icon="lock" eyebrow={props.registering ? "JOIN THE GANG" : "WELCOME BACK"} title={props.registering ? "ยินดีต้อนรับสมองใหม่" : "พร้อมป่วนเพื่อนหรือยัง?"} description={props.registering ? "สร้างบัญชี แล้วไปสะสมความพยายามกัน" : "เข้าสู่ระบบเพื่อสร้างห้องหรือเข้าร่วมกับเพื่อน"} onBack={props.onBack}>
    <nav class="mt-6 flex gap-1 border-b" aria-label="บัญชีผู้ใช้">
      <a href={props.loginHref} class={tabClass(!props.registering)} aria-current={!props.registering ? "page" : undefined} onClick={e => { e.preventDefault(); if (!props.busy) props.onNavigate(props.loginHref); }}>เข้าสู่ระบบ</a>
      <a href={props.registerHref} class={tabClass(props.registering)} aria-current={props.registering ? "page" : undefined} onClick={e => { e.preventDefault(); if (!props.busy) props.onNavigate(props.registerHref); }}>สมัครสมาชิก</a>
    </nav>
    <form class="mt-6" onSubmit={e => { e.preventDefault(); props.onSubmit({ username: username(), password: password(), ...(props.registering ? { name: displayName() } : {}) }); }}>
      <fieldset disabled={props.busy} class="flex min-w-0 flex-col gap-3" aria-busy={props.busy}>
        <Show when={props.registering}>
          <label for="display-name" class="text-sm font-medium">ชื่อเล่น</label>
          <Input id="display-name" name="nickname" value={displayName()} onInput={e => setDisplayName(e.currentTarget.value)} required maxlength={32} autocomplete="nickname" placeholder="ชื่อที่เพื่อน ๆ จะเห็น" />
        </Show>
        <label for="username" class="mt-1 text-sm font-medium">ชื่อผู้ใช้</label>
        <Input id="username" name="username" value={username()} onInput={e => setUsername(e.currentTarget.value)} required minlength={3} maxlength={24} pattern="[A-Za-z0-9_]+" autocomplete="username" placeholder="a–z, 0–9 หรือ _" />
        <label for="password" class="mt-1 text-sm font-medium">รหัสผ่าน</label>
        <Input id="password" name="password" type="password" value={password()} onInput={e => setPassword(e.currentTarget.value)} required minlength={props.registering ? 8 : undefined} maxlength={128} autocomplete={props.registering ? "new-password" : "current-password"} placeholder={props.registering ? "อย่างน้อย 8 ตัวอักษร" : "กรอกรหัสผ่านของคุณ"} />
        <Show when={props.error}><p class="form-error" role="alert">{props.error}</p></Show>
        <Button type="submit" class="mt-3 w-full" disabled={props.busy}>{props.busy ? "กำลังเรียกเซลล์สมอง…" : props.registering ? "สมัครสมาชิกและเริ่มเล่น" : "เข้าสู่ระบบ"}</Button>
      </fieldset>
    </form>
  </FormPage>;
}
