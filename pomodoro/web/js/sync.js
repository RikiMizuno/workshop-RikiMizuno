import { loadState, saveState } from "./storage.js";

export function mergeHistory(first, second) {
  const entries = new Map();
  for (const entry of [...first, ...second]) {
    if (!entries.has(entry.sessionId)) entries.set(entry.sessionId, entry);
  }
  return [...entries.values()].sort((a, b) => a.sessionId - b.sessionId);
}

// 保存側の状態を正とし、このタブだけが持つ過去の完了履歴を失わないよう統合する。
export function reconcile(stored, local) {
  const earlier = local.history.filter((entry) => entry.sessionId < stored.timer.sessionId);
  const history = mergeHistory(stored.history, earlier);
  return history.length === stored.history.length ? stored : { ...stored, history };
}

// 他のタブで更新された状態に変更を重ねてから保存し、古い状態での上書きを防ぐ。
// 戻り値の previous は変更を適用する直前の状態で、完了の通知や読み上げの判定に使う。
export function commit(storage, current, change, nowMs) {
  const loaded = loadState(storage);
  if (loaded.status !== "loaded" && loaded.status !== "empty") {
    const state = change(current.state, nowMs);
    return {
      current: { state, revision: current.revision },
      previous: current.state,
      storageStatus: loaded.status,
      saved: false,
    };
  }

  const base = loaded.status === "loaded" && loaded.revision > current.revision
    ? { state: reconcile(loaded.state, current.state), revision: loaded.revision }
    : current;
  const state = change(base.state, nowMs);
  if (state === base.state) {
    return { current: base, previous: base.state, storageStatus: loaded.status, saved: false };
  }

  const revision = Math.max(base.revision, loaded.revision ?? 0) + 1;
  const saved = saveState(storage, state, revision);
  return {
    current: { state, revision: saved ? revision : base.revision },
    previous: base.state,
    storageStatus: saved ? "saved" : "saveFailed",
    saved,
  };
}

// 他のタブの保存を受け取ったとき、より新しい状態だけを採用する。
export function receive(storage, current) {
  const loaded = loadState(storage);
  if (loaded.status !== "loaded") return { current, storageStatus: loaded.status };
  if (loaded.revision <= current.revision) return { current, storageStatus: loaded.status };
  return {
    current: { state: reconcile(loaded.state, current.state), revision: loaded.revision },
    storageStatus: loaded.status,
  };
}
