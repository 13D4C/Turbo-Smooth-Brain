import { ErrorBoundary, For, Show, Suspense, createSignal, lazy } from "solid-js";
import { time } from "../api";
import type { History, ImagePreview, User } from "../types";
const RoundComments = lazy(() => import("./RoundComments").then(module => ({ default: module.RoundComments })));

const outcomes = { playing: "กำลังคิด…", solved: "ตอบถูกแล้ว", surrendered: "ยอมแพ้แล้ว", ended: "จบรอบโดยเจ้าของห้อง" };

export function RoundHistoryItem(props: { history: History; code: string; user: User; onViewImage: (image: ImagePreview) => void }) {
  const [expanded, setExpanded] = createSignal(false);
  return <details class="history-item" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary><span class="history-round">รอบ {props.history.round}</span><div><strong>{props.history.topic}</strong><p>{new Date(props.history.finished_at).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })} <span>·</span> {props.history.results.length} คนทาย</p></div><span class="history-chevron">⌄</span></summary>
    <div class="history-details"><Show when={props.history.hint}><p>คำใบ้: {props.history.hint}</p></Show>
      <For each={props.history.results}>{result => <div class="history-result"><strong>{result.name}</strong><span class={`result-text ${result.outcome}`}>{outcomes[result.outcome]}</span><span class="mono">{time(result.elapsed_ms)}</span></div>}</For>
      <Show when={expanded()}><ErrorBoundary fallback={<div class="comments-empty" role="alert">โหลดคอมเมนต์ไม่สำเร็จ ลองรีเฟรชหน้าอีกครั้ง</div>}><Suspense fallback={<div class="comments-empty" role="status">กำลังโหลดคอมเมนต์…</div>}><RoundComments code={props.code} round={props.history.round} user={props.user} onViewImage={props.onViewImage} /></Suspense></ErrorBoundary></Show>
    </div>
  </details>;
}
