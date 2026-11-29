import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount } from "solid-js";
import { api, ApiError, time } from "../api";
import { startPolling } from "../polling";
import { rankScores, type LeaderboardSort } from "../leaderboard";
import type { RoomSummary, Score, User } from "../types";
import { Brain, Icon } from "../components/Icons";
import { Leaderboard, LeaderboardSortControl } from "../components/Leaderboard";
import { RankBrain } from "../components/RankBrain";
import { Button } from "../components/ui/button";
import "../leaderboard.css";

export function LeaderboardPage(props: {
  code: string;
  user: User;
  busy: boolean;
  onSelectRoom: (code: string, replace?: boolean) => void;
  onHome: () => void;
  onPlay: (code: string) => void;
  onCreate: () => void;
  onUnauthorized: () => void;
}) {
  const [rooms, setRooms] = createSignal<RoomSummary[]>([]);
  const [scores, setScores] = createSignal<Score[]>([]);
  const [sort, setSort] = createSignal<LeaderboardSort>("time");
  const [roomsLoading, setRoomsLoading] = createSignal(true);
  const [scoresLoading, setScoresLoading] = createSignal(!!props.code);
  const [roomsError, setRoomsError] = createSignal("");
  const [scoresError, setScoresError] = createSignal("");
  const [updatedAt, setUpdatedAt] = createSignal<number | null>(null);
  const ranked = createMemo(() => rankScores(scores(), sort()));
  const currentRoom = createMemo(() => rooms().find(room => room.code === props.code));
  const myIndex = createMemo(() => ranked().findIndex(score => score.user_id === props.user.id));
  const mine = createMemo(() => ranked().find(score => score.user_id === props.user.id));
  const totals = createMemo(() => ranked().reduce((sum, score) => ({ time: sum.time + score.total_ms, surrenders: sum.surrenders + score.surrenders }), { time: 0, surrenders: 0 }));
  const roomsController = new AbortController();
  let roomsFetching = false;
  let refreshScores = () => {};
  let heading!: HTMLHeadingElement;

  async function loadRooms() {
    if (roomsFetching) return;
    roomsFetching = true; setRoomsLoading(true); setRoomsError("");
    try {
      const next = await api<RoomSummary[]>("/rooms", undefined, roomsController.signal);
      if (roomsController.signal.aborted) return;
      setRooms(next);
      if (!props.code && next.length) props.onSelectRoom(next[0].code, true);
    } catch (error) {
      if (roomsController.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) props.onUnauthorized();
      else setRoomsError(error instanceof Error ? error.message : "โหลดรายชื่อห้องไม่สำเร็จ");
    } finally { roomsFetching = false; if (!roomsController.signal.aborted) setRoomsLoading(false); }
  }

  onMount(() => { heading.focus({ preventScroll: true }); void loadRooms(); });
  onCleanup(() => roomsController.abort());
  createEffect(on(() => props.code, code => {
    setScores([]); setScoresError(""); setUpdatedAt(null); setScoresLoading(!!code);
    if (!code) { refreshScores = () => {}; return; }
    const poll = startPolling(async signal => {
      setScoresLoading(true);
      try {
        const next = await api<Score[]>(`/rooms/${code}/leaderboard`, undefined, signal);
        if (signal.aborted) return;
        setScores(previous => {
          const byId = new Map(previous.map(score => [score.user_id, score]));
          const shared = next.map(score => {
            const old = byId.get(score.user_id);
            return old && old.name === score.name && old.total_ms === score.total_ms && old.surrenders === score.surrenders && old.solved === score.solved && old.rounds === score.rounds ? old : score;
          });
          return shared.length === previous.length && shared.every((score, index) => score === previous[index]) ? previous : shared;
        });
        setScoresError(""); setUpdatedAt(Date.now());
      } finally { if (!signal.aborted) setScoresLoading(false); }
    }, { interval: 3000, onError: error => {
      if (error instanceof ApiError && error.status === 401) props.onUnauthorized();
      else setScoresError(error instanceof Error ? error.message : "โหลดอันดับไม่สำเร็จ");
    } });
    refreshScores = poll.refresh;
    onCleanup(poll.stop);
  }));

  const metric = (score: Score) => sort() === "time" ? time(score.total_ms) : `${score.surrenders} ครั้ง`;

  return <main class="leaderboard-page content-width">
    <a href="/" class="leaderboard-back" onClick={event => { event.preventDefault(); props.onHome(); }}><Icon name="arrowLeft" size={17} />กลับหน้าหลัก</a>
    <div class="leaderboard-page-heading">
      <div><span class="leaderboard-eyebrow"><Icon name="trophy" size={17} />THE SMOOTH BRAIN HALL OF FAME</span><h1 ref={heading} tabindex={-1} class="outline-none">หอเกียรติยศ<span>สมองเรียบ</span></h1><p>คิดนานแค่ไหน ก็มีที่ให้คุณบนกระดานนี้</p></div>
      <div class="leaderboard-room-picker"><label for="leaderboard-room">เลือกห้องของคุณ</label><div><Icon name="users" size={18} /><select id="leaderboard-room" value={props.code} disabled={props.busy || roomsLoading() || (!rooms().length && !props.code)} onChange={event => props.onSelectRoom(event.currentTarget.value)}>
        <Show when={!props.code}><option value="">{roomsLoading() ? "กำลังโหลดห้อง…" : "ยังไม่มีห้อง"}</option></Show>
        <Show when={props.code && !currentRoom()}><option value={props.code}>ห้อง {props.code}</option></Show>
        <For each={rooms()}>{room => <option value={room.code} selected={room.code === props.code}>{room.name} · {room.code}</option>}</For>
      </select></div></div>
    </div>

    <Show when={roomsError()}><div class="leaderboard-error" role="alert"><Icon name="info" size={18} /><span>{roomsError()}</span><Button variant="outline" size="sm" onClick={() => void loadRooms()}>โหลดห้องอีกครั้ง</Button></div></Show>
    <Show when={props.code} fallback={<section class="leaderboard-no-room"><Brain folds={0} /><h2>{roomsLoading() ? "กำลังหาห้องของคุณ…" : roomsError() ? "ยังโหลดห้องไม่ได้" : "ห้องแรก ตำแหน่งแรก รอคุณอยู่"}</h2><p>สร้างห้องหรือเข้าร่วมกับเพื่อน แล้วกลับมาดูว่าใครเป็นตัวตึงประจำห้อง</p><div><Button onClick={props.onCreate}><Icon name="plus" size={18} />สร้างห้องใหม่</Button><Button variant="outline" onClick={props.onHome}>เข้าร่วมห้อง</Button></div></section>}>
      <div class="leaderboard-context"><div><span class="status-pill">{props.code}</span><strong>{currentRoom()?.name || `ห้อง ${props.code}`}</strong></div><Button variant="outline" size="sm" disabled={props.busy} onClick={() => props.onPlay(props.code)}><Icon name="arrowLeft" size={16} />ไปห้องเล่นเกม</Button></div>
      <Show when={scoresError()}><div class="leaderboard-error" role="alert"><Icon name="info" size={18} /><span>{scoresError()}{updatedAt() ? " · กำลังแสดงข้อมูลที่โหลดสำเร็จล่าสุด" : ""}</span><Button variant="outline" size="sm" disabled={scoresLoading()} onClick={() => refreshScores()}>ลองอีกครั้ง</Button></div></Show>

      <div class="leaderboard-overview" aria-label="สถิติรวมของห้อง">
        <div><span class="icon-tile blue"><Icon name="users" size={20} /></span><div><span>ผู้เล่นที่มีสถิติ</span><strong>{updatedAt() ? ranked().length : "—"}<small>คน</small></strong></div></div>
        <div><span class="icon-tile yellow"><Icon name="clock" size={20} /></span><div><span>เวลาคิดสะสมทั้งห้อง</span><strong class="mono">{updatedAt() ? time(totals().time) : "—"}</strong></div></div>
        <div><span class="icon-tile red"><Icon name="flag" size={20} /></span><div><span>ยอมแพ้รวม</span><strong>{updatedAt() ? totals().surrenders : "—"}<small>ครั้ง</small></strong></div></div>
      </div>

      <div class="leaderboard-ranking-heading"><div><h2>ตัวตึงประจำห้อง</h2><p>{sort() === "time" ? "เรียงตามเวลาคิดสะสม" : "เรียงตามจำนวนครั้งที่ยอมแพ้"} · ยิ่งมาก ยิ่งอันดับสูง</p></div><LeaderboardSortControl sort={sort()} onSort={setSort} /></div>
      <Show when={!scoresLoading() || updatedAt()} fallback={<div class="leaderboard-podium-loading" role="status"><span class="loader" /><p>กำลังจัดแท่นให้ตัวตึง…</p></div>}>
        <Show when={ranked().length > 0} fallback={<div class="leaderboard-empty-results"><Brain folds={0} /><div><h3>{scoresError() && !updatedAt() ? "ยังโหลดอันดับไม่ได้" : "ยังไม่มีแชมป์ประจำห้อง"}</h3><p>{scoresError() && !updatedAt() ? "กดลองอีกครั้งด้านบนเพื่อโหลดสถิติ" : "จบรอบแรกแล้ว สถิติของผู้เล่นจะมาขึ้นอันดับที่นี่"}</p></div></div>}>
          <div class="leaderboard-podium"><For each={[2, 1, 3]}>{rank => <article class={`podium-card podium-rank-${rank}`}>
            <span class="podium-position">{rank === 1 ? <Icon name="crown" size={16} /> : <Icon name="trophy" size={14} />}อันดับ {rank}</span>
            <Show when={ranked()[rank - 1]} fallback={<><div class="podium-waiting"><Icon name="users" size={38} /></div><h3>รอผู้ท้าชิง</h3><p>ที่ตรงนี้อาจเป็นของคุณ</p></>}>{score => <>
              <RankBrain rank={rank} /><h3>{score().name}<Show when={score().user_id === props.user.id}><span class="you-label">คุณ</span></Show></h3>
              <p class="podium-brain-label">{rank === 1 ? "เรียบสนิท ไม่มีรอยหยัก" : rank === 2 ? "เกือบเรียบแล้ว อีกนิดเดียว" : "ตัวตึงสมองเรียบ"}</p>
              <strong class="podium-metric">{metric(score())}</strong><span class="podium-metric-label">{sort() === "time" ? "เวลาคิดสะสม" : "ยอมแพ้สะสม"}</span>
              <div class="podium-footer"><span>{score().solved} ตอบถูก</span><span>{score().rounds} รอบที่เล่น</span></div>
            </>}</Show>
          </article>}</For></div>
        </Show>
      </Show>

      <section class="leaderboard-own-rank" aria-label="อันดับของคุณ">
        <Show when={mine()} fallback={<><div class="icon-tile blue"><Icon name="users" size={24} /></div><div><span>อันดับของคุณ</span><h3>{scoresError() && !updatedAt() ? "ยังโหลดอันดับไม่ได้" : updatedAt() ? "ยังไม่มีอันดับ" : "กำลังโหลดอันดับ…"}</h3><p>{scoresError() && !updatedAt() ? "ลองโหลดข้อมูลใหม่อีกครั้ง" : "เล่นรอบแรก แล้วสถิติของคุณจะมาอยู่ที่นี่"}</p></div></>}>{score => <>
          <RankBrain rank={myIndex() + 1} /><div><span>อันดับของคุณ</span><h3>#{myIndex() + 1} <span>{score().name}</span></h3><p>{score().solved} ตอบถูก · {score().rounds} รอบที่เล่น</p></div><div class="own-rank-stat"><span>เวลาสะสม</span><strong>{time(score().total_ms)}</strong></div><div class="own-rank-stat"><span>ยอมแพ้</span><strong>{score().surrenders} ครั้ง</strong></div>
        </>}</Show>
      </section>

      <Show when={updatedAt() || scoresLoading()}><Leaderboard scores={ranked()} sort={sort()} onSort={setSort} loading={scoresLoading() && !updatedAt()} userId={props.user.id} hideControls title="อันดับผู้เล่นทั้งหมด" /></Show>
      <div class="leaderboard-update"><span classList={{ "leaderboard-live": !scoresError() && !!updatedAt() }}><i />{scoresError() ? "การอัปเดตขัดข้อง" : "อัปเดตอัตโนมัติทุก 3 วินาที"}<Show when={updatedAt()}>{updated => <> · ล่าสุด {new Date(updated()).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</>}</Show></span><Button variant="ghost" size="sm" disabled={scoresLoading()} onClick={() => refreshScores()}><Icon name="refresh" size={16} />{scoresLoading() ? "กำลังอัปเดต…" : "อัปเดตตอนนี้"}</Button></div>
      <p class="leaderboard-page-footnote"><Icon name="info" size={15} />อันดับรวมสถิติที่บันทึกแล้วของห้องนี้ รวมผู้เล่นที่ออกจากห้องไปแล้ว ผู้เล่นที่ยังไม่เคยจบรอบจะยังไม่มีอันดับ</p>
    </Show>
  </main>;
}
