import { Show, createSignal } from "solid-js";
import { Icon } from "../components/Icons";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { FormPage } from "./FormPage";

export function CreateRoomPage(props: {
  busy: boolean;
  error: string;
  onBack: () => void;
  onSubmit: (name: string) => void;
}) {
  const [roomName, setRoomName] = createSignal("");

  return <FormPage icon="plus" eyebrow="START A NEW ROOM" title="ตั้งแก๊งสมองเรียบ" description="ตั้งชื่อห้อง แล้วชวนเพื่อนมาเล่นได้เลย" onBack={props.onBack}>
    <form class="mt-7" onSubmit={e => { e.preventDefault(); props.onSubmit(roomName()); }}>
      <fieldset disabled={props.busy} class="flex min-w-0 flex-col gap-3" aria-busy={props.busy}>
        <label for="room-name" class="text-sm font-medium">ชื่อห้อง</label>
        <Input id="room-name" name="room-name" value={roomName()} onInput={e => setRoomName(e.currentTarget.value)} required maxlength={48} autocomplete="off" placeholder="เช่น แก๊งนี้ไม่มีใครคิดออก" />
        <div class="soft-note mt-2"><Icon name="users" size={18} />เล่นด้วยกัน 2–12 คน · หัวข้อไม่ซ้ำในห้อง</div>
        <Show when={props.error}><p class="form-error" role="alert">{props.error}</p></Show>
        <div class="mt-4 flex gap-3"><Button variant="outline" onClick={props.onBack} disabled={props.busy}>ยกเลิก</Button><Button type="submit" class="flex-1" disabled={props.busy || !roomName().trim()}>{props.busy ? "กำลังสร้างห้อง…" : "สร้างห้องใหม่"}</Button></div>
      </fieldset>
    </form>
  </FormPage>;
}
