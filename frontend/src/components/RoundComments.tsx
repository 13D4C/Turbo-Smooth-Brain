import { For, Show, createEffect, createMemo, createSignal, createUniqueId, on, onCleanup } from "solid-js";
import { api } from "../api";
import { startPolling } from "../polling";
import type { ImagePreview, RoundComment, User } from "../types";
import { Icon } from "./Icons";
import { Button } from "./ui/button";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const imageTypes = ["image/jpeg", "image/png", "image/gif", "image/webp"];

export function RoundComments(props: { code: string; round: number; user: User; onViewImage: (image: ImagePreview) => void }) {
  const threadKey = createMemo(() => `${props.code}:${props.round}`);
  const inputId = createUniqueId();
  const [comments, setComments] = createSignal<RoundComment[]>([]);
  const [text, setText] = createSignal("");
  const [file, setFile] = createSignal<File | null>(null);
  const [preview, setPreview] = createSignal("");
  const [loading, setLoading] = createSignal(true);
  const [posting, setPosting] = createSignal(false);
  const [error, setError] = createSignal("");
  const [loadError, setLoadError] = createSignal("");
  const [dragging, setDragging] = createSignal(false);
  const [sent, setSent] = createSignal(false);
  let fileInput!: HTMLInputElement;
  let list!: HTMLDivElement;
  let upload: AbortController | undefined;
  let refresh = () => {};
  let postVersion = 0;

  function clearAttachment() {
    setFile(null); setPreview("");
    if (fileInput) fileInput.value = "";
  }
  function attach(candidate?: File) {
    if (!candidate || posting()) return;
    setError(""); setSent(false);
    if (!candidate.size || candidate.size > MAX_IMAGE_BYTES) { setError("รูปต้องมีขนาดไม่เกิน 5 MB และต้องไม่ใช่ไฟล์ว่าง"); return; }
    if (!imageTypes.includes(candidate.type) && !(candidate.type === "" && /\.(jpe?g|png|gif|webp)$/i.test(candidate.name))) {
      setError("รองรับรูป JPG, PNG, GIF และ WebP"); return;
    }
    setFile(candidate); setPreview(URL.createObjectURL(candidate));
  }

  createEffect(() => {
    const url = preview();
    onCleanup(() => { if (url) URL.revokeObjectURL(url); });
  });

  createEffect(on(threadKey, key => {
    const [code, round] = key.split(":");
    let disposed = false;
    setComments([]); setText(""); clearAttachment(); setError(""); setLoadError(""); setSent(false); setPosting(false); setLoading(true);
    const poll = startPolling(async signal => {
      if (posting()) return;
      const version = postVersion;
      const atBottom = !list || list.scrollHeight - list.scrollTop - list.clientHeight < 64;
      try {
        const next = await api<RoundComment[]>(`/rooms/${code}/rounds/${round}/comments`, undefined, signal);
        if (signal.aborted || posting() || version !== postVersion) return;
        setComments(previous => {
          const byId = new Map(previous.map(comment => [comment.id, comment]));
          const shared = next.map(comment => byId.get(comment.id) || comment);
          return shared.length === previous.length && shared.every((comment, index) => comment === previous[index]) ? previous : shared;
        });
        setLoadError("");
        if (atBottom) queueMicrotask(() => { if (!disposed && list) list.scrollTop = list.scrollHeight; });
      } finally { if (!signal.aborted) setLoading(false); }
    }, { interval: 3000, onError: error => {
      setLoadError(error instanceof Error ? error.message : "โหลดคอมเมนต์ไม่สำเร็จ");
    } });
    refresh = poll.refresh;
    onCleanup(() => { disposed = true; poll.stop(); upload?.abort(); upload = undefined; });
  }));

  async function submit() {
    if (posting() || (!text().trim() && !file())) return;
    const key = threadKey();
    const [code, round] = key.split(":");
    const body = new FormData();
    body.append("text", text().trim());
    const attachment = file();
    if (attachment) body.append("image", attachment);
    const controller = new AbortController();
    upload = controller;
    postVersion++;
    setPosting(true); setError(""); setSent(false);
    try {
      const comment = await api<RoundComment>(`/rooms/${code}/rounds/${round}/comments`, body, controller.signal);
      if (threadKey() !== key || controller.signal.aborted) return;
      setComments(previous => [...previous.filter(existing => existing.id !== comment.id), comment].sort((a, b) => a.id.localeCompare(b.id)).slice(-100));
      setText(""); clearAttachment(); setSent(true);
      queueMicrotask(() => { if (list) list.scrollTop = list.scrollHeight; });
    } catch (error) {
      if (threadKey() === key && !controller.signal.aborted) setError(error instanceof Error ? error.message : "ส่งคอมเมนต์ไม่สำเร็จ ลองอีกครั้งนะ");
    } finally {
      postVersion++;
      if (threadKey() === key && !controller.signal.aborted) { setPosting(false); upload = undefined; }
    }
  }

  return <section class="round-comments" aria-labelledby={`${inputId}-heading`}>
    <div class="comments-heading"><div class="icon-tile blue"><Icon name="comment" size={21} /></div><div><h3 id={`${inputId}-heading`}>คอมเมนต์โจทย์รอบที่ {props.round}</h3><p>แซวเพื่อนด้วยข้อความหรือรูปก็ได้ · กดรูปเพื่อดูขนาดใหญ่</p></div><span class="status-pill">{comments().length} คอมเมนต์</span></div>
    <div class="comments-list" ref={list} role="log" aria-label={`คอมเมนต์รอบที่ ${props.round}`} aria-relevant="additions">
      <Show when={!loading()} fallback={<div class="comments-empty" role="status"><span class="loader" />กำลังโหลดคอมเมนต์…</div>}>
        <For each={comments()} fallback={<div class="comments-empty"><Icon name="comment" size={28} /><p>ยังไม่มีคอมเมนต์ ส่งรูปเปิดวงก่อนได้เลย</p></div>}>{(comment, index) => <article class="comment-entry">
          <span class={`avatar avatar-${index() % 4}`} aria-hidden="true">{comment.name.slice(0, 1).toLocaleUpperCase("th")}</span>
          <div class="comment-body"><div class="comment-author"><strong>{comment.name}</strong><Show when={comment.user_id === props.user.id}><span class="you-label">คุณ</span></Show><time datetime={new Date(comment.created_at).toISOString()} title={new Date(comment.created_at).toLocaleString("th-TH")}>{new Date(comment.created_at).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })}</time></div>
            <Show when={comment.text}><p class="comment-text">{comment.text}</p></Show>
            <Show when={comment.image}>{image => <button class="comment-image" aria-label={`ดูรูปจาก ${comment.name} รอบที่ ${comment.round}`} onClick={() => props.onViewImage({ url: image().url, label: `รูปจาก ${comment.name} · รอบที่ ${comment.round}` })}>
              <img src={image().url} alt={`รูปแนบจาก ${comment.name}`} width={image().width} height={image().height} loading="lazy" decoding="async" />
              <span><Icon name="expand" size={15} />ดูรูปเต็ม</span>
            </button>}</Show>
          </div>
        </article>}</For>
      </Show>
    </div>
    <Show when={loadError()}><div class="comments-load-error" role="alert"><span>{loadError()}</span><button type="button" onClick={() => refresh()}>ลองอีกครั้ง</button></div></Show>
    <form class="comment-composer" classList={{ "is-dragging": dragging() }} onSubmit={event => { event.preventDefault(); void submit(); }} onDragOver={event => { event.preventDefault(); if (!posting()) setDragging(true); }} onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false); }} onDrop={event => {
      event.preventDefault(); setDragging(false);
      if ((event.dataTransfer?.files.length || 0) > 1) { setError("แนบรูปได้ครั้งละ 1 รูปนะ"); return; }
      attach(event.dataTransfer?.files[0]);
    }}>
      <label for={`${inputId}-text`} class="sr-only">คอมเมนต์โจทย์รอบที่ {props.round}</label>
      <textarea id={`${inputId}-text`} value={text()} onInput={event => { setText(event.currentTarget.value); setSent(false); }} placeholder="คอมเมนต์โจทย์นี้ หรือแนบรูปไว้แซวเพื่อน…" maxlength={1000} rows={2} disabled={posting()} onPaste={event => {
        const image = Array.from(event.clipboardData?.items || []).find(item => item.kind === "file" && item.type.startsWith("image/"));
        if (image) { event.preventDefault(); attach(image.getAsFile() || undefined); }
      }} onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); void submit(); } }} />
      <Show when={file()}>{attachment => <div class="comment-attachment"><img src={preview()} alt="รูปที่เลือกก่อนส่ง" /><div><strong>{attachment().name}</strong><span>{(attachment().size / 1024 / 1024).toFixed(2)} MB</span></div><Button variant="ghost" size="icon" aria-label="นำรูปแนบออก" disabled={posting()} onClick={clearAttachment}><Icon name="close" size={18} /></Button></div>}</Show>
      <Show when={error()}><p class="form-error" role="alert">{error()}</p></Show>
      <div class="comment-composer-actions"><input ref={fileInput} id={`${inputId}-file`} type="file" accept={imageTypes.join(",")} class="sr-only" tabindex={-1} disabled={posting()} onChange={event => { attach(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} /><Button variant="outline" size="sm" disabled={posting()} onClick={() => fileInput.click()}><Icon name="image" size={17} />แนบรูป</Button><span>ลากรูปมาวาง หรือ Ctrl+V · ไม่เกิน 5 MB</span><Button type="submit" size="sm" disabled={posting() || (!text().trim() && !file())}><Show when={posting()} fallback={<Icon name="send" size={16} />}><span class="loader" /></Show>{posting() ? "กำลังส่ง…" : "ส่งคอมเมนต์"}</Button></div>
      <Show when={sent()}><p class="comment-sent" role="status"><Icon name="check" size={15} />ส่งคอมเมนต์แล้ว</p></Show>
    </form>
    <p class="comments-footnote">ข้อความและรูปเก็บแยกตามโจทย์ ดูย้อนหลังได้ในประวัติหัวข้อ · แสดง 100 คอมเมนต์ล่าสุด</p>
  </section>;
}
