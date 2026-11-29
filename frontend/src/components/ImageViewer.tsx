import { Show, createEffect, createSignal, onCleanup } from "solid-js";
import type { ImagePreview } from "../types";
import { Icon } from "./Icons";
import { Button } from "./ui/button";

export function ImageViewer(props: { image: ImagePreview | null; onClose: () => void }) {
  let dialog!: HTMLDialogElement;
  const [loading, setLoading] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  onCleanup(() => { if (dialog?.open) dialog.close(); });

  createEffect(() => {
    const image = props.image;
    setLoading(!!image); setFailed(false);
    if (!dialog) return;
    if (image && !dialog.open) dialog.showModal();
    if (!image && dialog.open) dialog.close();
  });

  return <dialog ref={dialog} class="image-viewer" aria-labelledby="image-viewer-title" onClose={props.onClose} onCancel={props.onClose} onClick={event => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) props.onClose();
  }}>
    <Show when={props.image} keyed>{image => <>
      <div class="image-viewer-header"><h2 id="image-viewer-title">{image.label}</h2><div>
        <a href={image.url} target="_blank" rel="noopener noreferrer" class="image-original">เปิดรูปต้นฉบับ<Icon name="expand" size={16} /></a>
        <Button variant="ghost" size="icon" aria-label="ปิดรูปภาพ" onClick={props.onClose}><Icon name="close" /></Button>
      </div></div>
      <div class="image-viewer-body">
        <Show when={loading()}><div class="image-viewer-status" role="status"><span class="loader" />กำลังโหลดรูป…</div></Show>
        <Show when={failed()}><p class="form-error" role="alert">โหลดรูปไม่ได้ ลองปิดแล้วเปิดใหม่ หรือกดเปิดรูปต้นฉบับ</p></Show>
        <img src={image.url} alt={image.label} classList={{ "image-loading": loading(), "image-failed": failed() }} onLoad={() => setLoading(false)} onError={() => { setLoading(false); setFailed(true); }} />
      </div>
    </>}</Show>
  </dialog>;
}
