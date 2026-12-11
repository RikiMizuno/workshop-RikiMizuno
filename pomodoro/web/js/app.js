import { createState, remainingTime, sessionDurations, transition } from "./timer.js";
import { summarizeProgress } from "./progress.js";
import { loadState, saveState } from "./storage.js";

const sessionLabels = { work: "作業", shortBreak: "短い休憩", longBreak: "長い休憩" };
const phaseSuffixes = { idle: "（待機中）", running: "中", paused: "（一時停止中）" };
const buttonLabels = { idle: "開始", running: "一時停止", paused: "再開" };
const storageErrors = {
  corrupt: "保存データが壊れているため復元できません。この画面での変更は保存されません。",
  unsupported: "保存データの形式に対応していません。この画面での変更は保存されません。",
  unavailable: "ブラウザーの保存領域を利用できません。この画面での変更は保存されません。",
};

const phase = document.getElementById("phase");
const time = document.getElementById("time");
const ring = document.getElementById("ring");
const toggle = document.getElementById("toggle");
const reset = document.getElementById("reset");
const completed = document.getElementById("completed");
const focusTime = document.getElementById("focus-time");
const announcement = document.getElementById("announcement");
const storageMessage = document.getElementById("storage-message");

const storage = {
  getItem: (key) => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
};
const restored = loadState(storage);
const canSave = restored.status === "loaded" || restored.status === "empty";
let state = restored.status === "loaded" ? restored.state : createState();
if (!canSave) storageMessage.textContent = storageErrors[restored.status];

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function formatFocusTime(durationMs) {
  const minutes = Math.floor(durationMs / 60_000);
  if (minutes < 60) return `${minutes}分`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 === 0 ? `${hours}時間` : `${hours}時間${minutes % 60}分`;
}

function render(nowMs) {
  const { timer, history } = state;
  const seconds = Math.ceil(remainingTime(timer, nowMs) / 1000);
  const totalSeconds = sessionDurations[timer.kind] / 1000;
  setText(phase, sessionLabels[timer.kind] + phaseSuffixes[timer.status]);
  setText(time, formatTime(seconds));
  ring.setAttribute("stroke-dashoffset", String(100 * (1 - seconds / totalSeconds)));
  setText(toggle, buttonLabels[timer.status]);

  const today = new Date(nowMs);
  const year = today.getFullYear();
  const month = today.getMonth();
  const day = today.getDate();
  const start = new Date(year, month, day).getTime();
  const end = new Date(year, month, day + 1).getTime();
  const progress = summarizeProgress(history, start, end);
  setText(completed, String(progress.completed));
  setText(focusTime, formatFocusTime(progress.focusTimeMs));
}

function update(action) {
  const nowMs = Date.now();
  const previous = state;
  state = transition(state, action, nowMs);
  render(nowMs);
  if (state === previous) return;

  if (canSave) {
    storageMessage.textContent = saveState(storage, state)
      ? ""
      : "変更を保存できませんでした。再読み込みすると最新の状態を失う場合があります。";
  }

  const { timer } = state;
  const label = sessionLabels[timer.kind];
  if (timer.sessionId !== previous.timer.sessionId) {
    announcement.textContent = `${sessionLabels[previous.timer.kind]}が完了しました。次は${label}です。`;
  } else if (action === "start") {
    const operation = previous.timer.status === "paused" ? "再開" : "開始";
    announcement.textContent = `${label}を${operation}しました。`;
  } else if (action === "pause") {
    announcement.textContent = `${label}を一時停止しました。`;
  } else if (action === "reset") {
    announcement.textContent = `${label}をリセットしました。`;
  }
}

toggle.addEventListener("click", () => update(state.timer.status === "running" ? "pause" : "start"));
reset.addEventListener("click", () => update("reset"));
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) update("tick");
});

update("tick");
toggle.disabled = false;
reset.disabled = false;
window.setInterval(() => update("tick"), 250);
