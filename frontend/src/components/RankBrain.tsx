import { Show } from "solid-js";
import { Brain, Icon } from "./Icons";

export function RankBrain(props: { rank: number }) {
  const tone = () => props.rank === 1 ? "gold" : props.rank === 2 ? "silver" : props.rank === 3 ? "bronze" : "blue";
  return <span class={`rank-brain rank-brain-${tone()}`}>
    <Show when={props.rank === 1}><span class="brain-crown"><Icon name="crown" size={16} /></span></Show>
    <Brain class="leaderboard-brain" tone={tone()} folds={props.rank - 1} label={`อันดับ ${props.rank} · ${props.rank === 1 ? "สมองเรียบสนิท" : `สมองมีรอยหยัก ${Math.min(11, props.rank - 1)} รอย`}`} />
  </span>;
}
