import assert from "node:assert/strict";
import test from "node:test";
import { createState, remainingTime, transition } from "../web/js/timer.js";
import { summarizeProgress } from "../web/js/progress.js";
import { loadState, saveState } from "../web/js/storage.js";

const minute = 60_000;
const day = 24 * 60 * minute;
const midnight = Date.UTC(2026, 11, 12);

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  };
}

test("一時停止中は時間が減らず、保存して再開しても残り時間から計測する", () => {
  const storage = memoryStorage();
  const running = transition(createState(), "start", midnight);
  const paused = transition(running, "pause", midnight + 7 * minute);
  assert.equal(saveState(storage, paused), true);

  const resumeAt = midnight + 30 * minute;
  const { state: restored } = loadState(storage);
  assert.equal(restored.timer.status, "paused");
  assert.equal(remainingTime(restored.timer, resumeAt), 18 * minute);

  const resumed = transition(restored, "start", resumeAt);
  const end = resumeAt + 18 * minute;
  assert.equal(remainingTime(resumed.timer, end - 1), 1);
  assert.equal(transition(resumed, "tick", end - 1), resumed);
  const completed = transition(resumed, "pause", end);
  assert.equal(completed.timer.kind, "shortBreak");
  assert.equal(completed.timer.status, "idle");
  assert.equal(remainingTime(completed.timer, end), 5 * minute);
  assert.equal(completed.history[0].completedAt, end);
});

test("日付をまたいで復元しても4回目の作業後は15分の休憩を開始せず待機する", () => {
  const storage = memoryStorage();
  let state = createState();
  let now = midnight - 115 * minute + 1_000;

  for (let i = 0; i < 3; i += 1) {
    state = transition(state, "start", now);
    now += 25 * minute;
    state = transition(state, "tick", now);
    assert.equal(state.timer.kind, "shortBreak");

    state = transition(state, "start", now);
    now += 5 * minute;
    state = transition(state, "tick", now);
    assert.equal(state.timer.kind, "work");
    assert.equal(state.timer.status, "idle");
  }

  state = transition(state, "start", now);
  assert.equal(saveState(storage, state), true);
  const { state: restored } = loadState(storage);
  const late = midnight + day + 60 * minute;
  const completed = transition(restored, "tick", late);
  assert.equal(completed.timer.kind, "longBreak");
  assert.equal(completed.timer.status, "idle");
  assert.equal(completed.timer.endsAt, null);
  assert.equal(remainingTime(completed.timer, late), 15 * minute);
  assert.deepEqual(summarizeProgress(completed.history, midnight - day, midnight), {
    completed: 3, focusTimeMs: 75 * minute,
  });
  assert.deepEqual(summarizeProgress(completed.history, midnight, midnight + day), {
    completed: 1, focusTimeMs: 25 * minute,
  });
  assert.equal(completed.history.at(-1).completedAt, midnight + 1_000);

  assert.equal(saveState(storage, completed), true);
  const { state: restoredBreak } = loadState(storage);
  assert.equal(transition(restoredBreak, "tick", late + minute), restoredBreak);
  state = transition(restoredBreak, "start", late);
  state = transition(state, "tick", late + 15 * minute);
  assert.equal(state.timer.kind, "work");
  assert.equal(state.timer.status, "idle");
  state = transition(state, "start", late + 15 * minute);
  state = transition(state, "tick", late + 40 * minute);
  assert.equal(state.timer.kind, "shortBreak");
  assert.equal(state.history.length, 5);
});

test("リセットは現在の作業を初期時間に戻し、完了履歴には加算しない", () => {
  let state = transition(createState(), "start", midnight);
  state = transition(state, "tick", midnight + 25 * minute);
  state = transition(state, "start", midnight + 25 * minute);
  state = transition(state, "tick", midnight + 30 * minute);
  state = transition(state, "start", midnight + 30 * minute);
  state = transition(state, "reset", midnight + 31 * minute);

  const later = midnight + 60 * minute;
  const idle = transition(state, "tick", later);
  assert.equal(idle.timer.status, "idle");
  assert.equal(remainingTime(idle.timer, later), 25 * minute);
  assert.deepEqual(summarizeProgress(idle.history, midnight, midnight + day), {
    completed: 1, focusTimeMs: 25 * minute,
  });
});

test("今日の進捗は日付の始まりを含み、翌日の始まりを含まない", () => {
  const history = [midnight - 1, midnight, midnight + day - 1, midnight + day]
    .map((completedAt) => ({ completedAt, durationMs: 25 * minute }));
  assert.deepEqual(summarizeProgress(history, midnight, midnight + day), {
    completed: 2, focusTimeMs: 50 * minute,
  });
});

test("未保存・破損・未対応の形式・ブラウザーの保存拒否を区別する", () => {
  assert.equal(loadState(memoryStorage()).status, "empty");
  assert.equal(loadState({ getItem: () => "{" }).status, "corrupt");
  assert.equal(loadState({ getItem: () => '{"version":2}' }).status, "unsupported");

  const unavailable = { getItem() { throw new DOMException("Blocked", "SecurityError"); } };
  assert.equal(loadState(unavailable).status, "unavailable");
  const full = { setItem() { throw new DOMException("Full", "QuotaExceededError"); } };
  assert.equal(saveState(full, createState()), false);
});

test("復元時は重複した完了履歴を拒否する", () => {
  const storage = memoryStorage();
  const running = transition(createState(), "start", midnight);
  const completed = transition(running, "tick", midnight + 25 * minute);
  const duplicate = [...completed.history, ...completed.history];
  assert.equal(saveState(storage, { ...completed, history: duplicate }), true);
  assert.equal(loadState(storage).status, "corrupt");
});
