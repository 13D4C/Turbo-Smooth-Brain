import { For, Show } from "solid-js";
import { time } from "../api";
import type { Score } from "../types";
import { Icon } from "./Icons";
import { RankBrain } from "./RankBrain";
import type { LeaderboardSort } from "../leaderboard";

export function LeaderboardSortControl(props: { sort: LeaderboardSort; onSort: (sort: LeaderboardSort) => void }) {
  return <div class="segmented" role="group" aria-label="เรียงอันดับตาม">
    <button classList={{ active: props.sort === "time" }} aria-pressed={props.sort === "time"} onClick={() => props.onSort("time")}><Icon name="clock" size={16} />เวลารวม</button>
    <button classList={{ active: props.sort === "surrenders" }} aria-pressed={props.sort === "surrenders"} onClick={() => props.onSort("surrenders")}><Icon name="flag" size={16} />ยอมแพ้</button>
  </div>;
}

export function Leaderboard(props: {
  scores: Score[];
  sort: LeaderboardSort;
  onSort: (sort: LeaderboardSort) => void;
  loading: boolean;
  userId?: string;
  hideControls?: boolean;
  title?: string;
}) {
  return <section class="data-panel leaderboard-panel">
    <div class="data-heading">
      <div><h2>{props.title || "หอเกียรติยศคนคิดนาน"}</h2><p>เวลาและแต้มสะสมจากทุกครั้งในห้องนี้ ยิ่งเยอะยิ่งอยู่อันดับบน</p><p class="brain-legend"><Icon name="sparkle" size={15} />อันดับยิ่งสูง สมองยิ่งเรียบ</p></div>
      <Show when={!props.hideControls}><LeaderboardSortControl sort={props.sort} onSort={props.onSort} /></Show>
    </div>
    <Show when={!props.loading || props.scores.length > 0} fallback={<div class="empty-state" role="status"><span class="loader" />กำลังนับความพยายาม…</div>}>
      <div class="table-scroll"><table aria-label="ลีดเดอร์บอร์ดสมองเรียบ">
        <thead><tr><th scope="col">อันดับ</th><th scope="col">ผู้เล่น</th><th scope="col">เวลาสะสม</th><th scope="col">ยอมแพ้</th><th scope="col">ตอบถูก</th><th scope="col">รอบที่เล่น</th></tr></thead>
        <tbody><For each={props.scores} fallback={<tr><td colspan={6} class="table-empty">ยังไม่มีสถิติ เริ่มเล่นรอบแรกกันเลย</td></tr>}>{(score, index) =>
          <tr class="leaderboard-row" classList={{ "my-score": score.user_id === props.userId }} style={{ "--row-delay": `${Math.min(index(), 8) * 25}ms` }}>
            <td><span class={`rank rank-${index()}`}>{index() + 1}</span></td>
            <td><div class="score-player">
              <RankBrain rank={index() + 1} />
              <div class="score-player-copy"><strong>{score.name}<Show when={score.user_id === props.userId}><span class="you-label">คุณ</span></Show></strong><span class="brain-caption">{index() === 0 ? "เรียบสนิท แชมป์สมองเรียบ" : index() === 1 ? "เกือบเรียบแล้ว อีกนิดเดียว" : index() === 2 ? "สมองยังเรียบอยู่" : "เริ่มมีรอยหยักแล้วนะ"}</span></div>
            </div></td>
            <td class="mono">{time(score.total_ms)}</td>
            <td><span class="surrender-count">{score.surrenders}</span> ครั้ง</td>
            <td>{score.solved} ครั้ง</td><td>{score.rounds} รอบ</td>
          </tr>
        }</For></tbody>
      </table></div>
    </Show>
  </section>;
}
