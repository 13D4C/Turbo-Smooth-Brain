import type { RecordResult, Room, User } from "./types";

function shareRows<T>(previous: T[], next: T[], key: (row: T) => string, equal: (a: T, b: T) => boolean): T[] {
  const byId = new Map(previous.map(row => [key(row), row]));
  const shared = next.map(row => { const old = byId.get(key(row)); return old && equal(old, row) ? old : row; });
  return shared.length === previous.length && shared.every((row, index) => row === previous[index]) ? previous : shared;
}

const sameUser = (a: User, b: User) => a.name === b.name;
const sameResult = (a: RecordResult, b: RecordResult) => a.round === b.round && a.name === b.name && a.outcome === b.outcome && a.elapsed_ms === b.elapsed_ms && a.finished_at === b.finished_at;

export function historyVersion(room: Room | null): number {
  return room?.stage === "finished" ? room.round : Math.max(0, (room?.round || 0) - 1);
}

export function mergeRoom(previous: Room | null, next: Room): Room {
  if (!previous || previous.code !== next.code) return next;

  if (next.revision <= previous.revision) return previous;
  return {
    ...next,
    players: shareRows(previous.players, next.players, user => user.id, sameUser),
    results: shareRows(previous.results, next.results, result => result.user_id, sameResult),
  };
}
