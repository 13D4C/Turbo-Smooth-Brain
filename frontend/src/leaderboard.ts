import type { Score } from "./types";

export type LeaderboardSort = "time" | "surrenders";

export function rankScores(scores: Score[], sort: LeaderboardSort): Score[] {
  return scores.filter(score => score.rounds > 0).sort((a, b) => {
    const primary = sort === "surrenders" ? b.surrenders - a.surrenders : b.total_ms - a.total_ms;
    const secondary = sort === "surrenders" ? b.total_ms - a.total_ms : b.surrenders - a.surrenders;
    return primary || secondary || (a.user_id === b.user_id ? 0 : a.user_id < b.user_id ? -1 : 1);
  });
}
