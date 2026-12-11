import assert from "node:assert/strict";
import test from "node:test";
import { createState, remainingTime, transition, updateSettings } from "../web/js/timer.js";
import { summarizeProgress } from "../web/js/progress.js";
import { loadState, saveState } from "../web/js/storage.js";
import { defaultSettings, parseSettings } from "../web/js/settings.js";
import { commit, mergeHistory, receive, reconcile } from "../web/js/sync.js";
import {
  completionNotice, defaultPreferences, loadPreferences, savePreferences, staleCompletionMs,
} from "../web/js/notifier.js";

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
  assert.equal(saveState(storage, paused, 1), true);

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
  assert.equal(saveState(storage, state, 1), true);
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

  assert.equal(saveState(storage, completed, 1), true);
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
  assert.equal(loadState({ getItem: () => '{"version":99}' }).status, "unsupported");

  const unavailable = { getItem() { throw new DOMException("Blocked", "SecurityError"); } };
  assert.equal(loadState(unavailable).status, "unavailable");
  const full = { setItem() { throw new DOMException("Full", "QuotaExceededError"); } };
  assert.equal(saveState(full, createState(), 1), false);
});

test("復元時は重複した完了履歴を拒否する", () => {
  const storage = memoryStorage();
  const running = transition(createState(), "start", midnight);
  const completed = transition(running, "tick", midnight + 25 * minute);
  const duplicate = [...completed.history, ...completed.history];
  assert.equal(saveState(storage, { ...completed, history: duplicate }, 1), true);
  assert.equal(loadState(storage).status, "corrupt");
});

test("待機中の設定変更はすぐ反映し、実行中の変更は次のセッションから反映する", () => {
  const settings = { ...defaultSettings, workMinutes: 50, shortBreakMinutes: 10 };
  const idle = updateSettings(createState(), settings);
  assert.equal(remainingTime(idle.timer, midnight), 50 * minute);

  let state = transition(createState(), "start", midnight);
  state = updateSettings(state, settings);
  assert.equal(remainingTime(state.timer, midnight + minute), 24 * minute);
  state = transition(state, "pause", midnight + 2 * minute);
  state = updateSettings(state, { ...settings, workMinutes: 40 });
  assert.equal(state.timer.remainingMs, 23 * minute);
  assert.equal(state.timer.durationMs, 25 * minute);

  state = transition(state, "start", midnight + 10 * minute);
  state = transition(state, "tick", midnight + 33 * minute);
  assert.equal(state.timer.kind, "shortBreak");
  assert.equal(remainingTime(state.timer, midnight + 33 * minute), 10 * minute);
  assert.equal(state.history[0].durationMs, 25 * minute);
});

test("設定は範囲外の値や数値以外を拒否し、項目ごとにエラーを返す", () => {
  assert.deepEqual(parseSettings({
    workMinutes: "30", shortBreakMinutes: " 5 ", longBreakMinutes: "20", longBreakInterval: "3",
  }), { settings: { workMinutes: 30, shortBreakMinutes: 5, longBreakMinutes: 20, longBreakInterval: 3 } });

  const { errors } = parseSettings({
    workMinutes: "0", shortBreakMinutes: "31", longBreakMinutes: "1.5", longBreakInterval: "abc",
  });
  assert.deepEqual(Object.keys(errors), [
    "workMinutes", "shortBreakMinutes", "longBreakMinutes", "longBreakInterval",
  ]);
  assert.match(errors.workMinutes, /1〜60/);
  assert.ok(parseSettings({ ...defaultSettings, longBreakInterval: "" }).errors.longBreakInterval);
});

test("長い休憩までの回数を変えても完了数を引き継ぎ、作業時間は当時の設定で集計する", () => {
  const storage = memoryStorage();
  let state = createState();
  let now = midnight;
  for (let i = 0; i < 3; i += 1) {
    state = transition(state, "start", now);
    now += state.timer.durationMs;
    state = transition(state, "tick", now);
    state = transition(state, "start", now);
    now += state.timer.durationMs;
    state = transition(state, "tick", now);
    if (i === 0) state = updateSettings(state, { ...defaultSettings, workMinutes: 50 });
  }
  assert.equal(state.cycleCount, 3);

  state = updateSettings(state, { ...defaultSettings, workMinutes: 50, longBreakInterval: 2 });
  assert.equal(saveState(storage, state, 1), true);
  state = loadState(storage).state;
  state = transition(state, "start", now);
  now += 50 * minute;
  state = transition(state, "tick", now);
  assert.equal(state.timer.kind, "longBreak");
  assert.equal(state.cycleCount, 0);
  assert.deepEqual(summarizeProgress(state.history, midnight, midnight + day), {
    completed: 4, focusTimeMs: (25 + 50 + 50 + 50) * minute,
  });
});

test("バージョン1の保存データは初期値の設定で移行し、履歴と回数を引き継ぐ", () => {
  const legacy = {
    version: 1,
    timer: {
      sessionId: 7, kind: "work", status: "paused", endsAt: null, remainingMs: 10 * minute,
    },
    history: [1, 3, 5].map((sessionId) => ({
      sessionId, completedAt: midnight + sessionId * minute, durationMs: 25 * minute,
    })),
  };
  const result = loadState({ getItem: () => JSON.stringify(legacy) });
  assert.equal(result.status, "loaded");
  assert.deepEqual(result.state.settings, defaultSettings);
  assert.equal(result.state.cycleCount, 3);
  assert.equal(result.state.timer.durationMs, 25 * minute);
  assert.equal(result.state.history.length, 3);

  const completed = transition(transition(result.state, "start", midnight), "tick", midnight + 10 * minute);
  assert.equal(completed.timer.kind, "longBreak");
});

test("通知は実行中のセッションが完了したときだけ、完了と次のセッションを伝える", () => {
  const running = transition(createState(), "start", midnight);
  const end = midnight + 25 * minute;
  const completed = transition(running, "tick", end + 500);
  assert.deepEqual(completionNotice(running, completed, end + 500), {
    sessionId: 1, title: "作業が完了しました", body: "次は短い休憩です。",
  });

  const paused = transition(running, "pause", midnight + minute);
  assert.equal(completionNotice(running, paused, midnight + minute), null);
  assert.equal(completionNotice(createState(), running, midnight), null);

  // 完了後に再読み込みしても、復元した状態からは完了が発生しない。
  const restoredAgain = transition(completed, "tick", end + 2_000);
  assert.equal(completionNotice(completed, restoredAgain, end + 2_000), null);
});

test("ページを閉じている間に完了したセッションは、再表示時に通知しない", () => {
  const running = transition(createState(), "start", midnight);
  const end = midnight + 25 * minute;
  const late = end + staleCompletionMs;
  assert.notEqual(completionNotice(running, transition(running, "tick", late), late), null);
  const tooLate = late + 1;
  const completed = transition(running, "tick", tooLate);
  assert.equal(completed.history.length, 1);
  assert.equal(completionNotice(running, completed, tooLate), null);
});

test("通知の設定は保存して復元し、不正な値や保存失敗では初期値を使う", () => {
  const storage = memoryStorage();
  assert.deepEqual(loadPreferences(storage), defaultPreferences);
  assert.equal(savePreferences(storage, { sound: false, desktop: true }), true);
  assert.deepEqual(loadPreferences(storage), { sound: false, desktop: true });

  assert.deepEqual(loadPreferences({ getItem: () => "{" }), defaultPreferences);
  assert.deepEqual(loadPreferences({ getItem: () => '{"sound":"yes","desktop":false}' }), defaultPreferences);
  const blocked = { getItem() { throw new DOMException("Blocked", "SecurityError"); } };
  assert.deepEqual(loadPreferences(blocked), defaultPreferences);
  const full = { setItem() { throw new DOMException("Full", "QuotaExceededError"); } };
  assert.equal(savePreferences(full, defaultPreferences), false);
});

function openTab(storage) {
  const loaded = loadState(storage);
  return loaded.status === "loaded"
    ? { state: loaded.state, revision: loaded.revision }
    : { state: createState(), revision: 0 };
}

function apply(storage, tab, action, nowMs) {
  return commit(storage, tab, (current, now) => transition(current, action, now), nowMs);
}

test("バージョン2の保存データは更新番号0で移行する", () => {
  const { settings, cycleCount, timer, history } = createState();
  const data = JSON.stringify({ version: 2, settings, cycleCount, timer, history });
  const result = loadState({ getItem: () => data });
  assert.equal(result.status, "loaded");
  assert.equal(result.revision, 0);
  assert.deepEqual(result.state, createState());
});

test("完了履歴はセッションIDで重複を除き、保存側に無い過去の完了だけを統合する", () => {
  const entry = (sessionId) => ({ sessionId, completedAt: midnight + sessionId, durationMs: 25 * minute });
  assert.deepEqual(mergeHistory([entry(3), entry(1)], [entry(1), entry(2)]), [entry(1), entry(2), entry(3)]);

  const stored = { ...createState(), timer: { ...createState().timer, sessionId: 4 }, history: [entry(1), entry(3)] };
  const local = { ...createState(), history: [entry(1), entry(2), entry(5)] };
  assert.deepEqual(reconcile(stored, local).history, [entry(1), entry(2), entry(3)]);
  assert.equal(reconcile(stored, { ...local, history: [entry(1)] }), stored);
});

test("他のタブで新しい状態が保存されていれば、古い状態のタブの操作はそれに重ねて保存する", () => {
  const storage = memoryStorage();
  let tabA = openTab(storage);
  let tabB = openTab(storage);

  tabA = apply(storage, tabA, "start", midnight).current;
  assert.equal(tabA.revision, 1);
  tabB = receive(storage, tabB).current;
  assert.equal(tabB.state.timer.status, "running");

  tabA = apply(storage, tabA, "pause", midnight + minute).current;
  // タブBは一時停止を受け取る前に操作しても、古い「実行中」で上書きしない。
  const result = apply(storage, tabB, "reset", midnight + 2 * minute);
  assert.equal(result.previous.timer.status, "paused");
  assert.equal(result.current.state.timer.status, "idle");
  assert.equal(result.current.revision, 3);
  assert.equal(loadState(storage).revision, 3);
});

test("両方のタブで完了を検知しても、完了は1回だけ記録し通知の基準は保存済みの状態になる", () => {
  const storage = memoryStorage();
  let tabA = apply(storage, openTab(storage), "start", midnight).current;
  let tabB = openTab(storage);
  const end = midnight + 25 * minute;

  const resultA = apply(storage, tabA, "tick", end + 100);
  assert.equal(resultA.current.state.history.length, 1);
  assert.notEqual(resultA.previous.timer.sessionId, resultA.current.state.timer.sessionId);

  const resultB = apply(storage, tabB, "tick", end + 200);
  assert.equal(resultB.saved, false);
  assert.equal(resultB.previous, resultB.current.state);
  assert.equal(resultB.current.state.history.length, 1);
  assert.equal(loadState(storage).state.history.length, 1);
});

test("他のタブで保存データが壊れたら、上書きせずに状態を返す", () => {
  const storage = memoryStorage();
  const tab = apply(storage, openTab(storage), "start", midnight).current;
  storage.setItem("pomodoro.snapshot", "{");

  assert.equal(receive(storage, tab).storageStatus, "corrupt");
  const result = apply(storage, tab, "pause", midnight + minute);
  assert.equal(result.storageStatus, "corrupt");
  assert.equal(result.saved, false);
  assert.equal(result.current.state.timer.status, "paused");
  assert.equal(storage.getItem("pomodoro.snapshot"), "{");
});
