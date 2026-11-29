export type User = { id: string; name: string };
export type Stage = "waiting" | "choosing" | "guessing" | "finished";
export type Outcome = "playing" | "solved" | "surrendered" | "ended";
export type RecordResult = { user_id: string; name: string; round: number; outcome: Outcome; elapsed_ms: number; finished_at: number | null };
export type Room = {
  code: string; name: string; host_id: string; players: User[]; stage: Stage;
  round: number; chooser_id: string | null; topic: string | null; hint: string;
  results: RecordResult[]; started_at: number | null; next_round_at: number | null;
  revision: number; server_now: number;
};
export type RoomSummary = { code: string; name: string; players: number; round: number; stage: Stage };
export type History = { round: number; topic: string; hint: string; chooser_id: string; finished_at: number; results: RecordResult[] };
export type Score = { user_id: string; name: string; total_ms: number; surrenders: number; solved: number; rounds: number };
export type CommentImage = { url: string; content_type: string; width: number; height: number; bytes: number };
export type RoundComment = {
  id: string; round: number; user_id: string; name: string;
  text: string; created_at: number; image: CommentImage | null;
};
export type ImagePreview = { url: string; label: string };
