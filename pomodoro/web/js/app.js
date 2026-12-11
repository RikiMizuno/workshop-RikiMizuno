import { createState, remainingTime, transition, updateSettings } from "./timer.js";
import { summarizeProgress } from "./progress.js";
import { parseSettings, settingLimits } from "./settings.js";
import { isSnapshotKey, loadState } from "./storage.js";
import { commit, receive } from "./sync.js";
import { completionNotice, createChime, loadPreferences, savePreferences } from "./notifier.js";

const sessionLabels = { work: "作業", shortBreak: "短い休憩", longBreak: "長い休憩" };
const phaseSuffixes = { idle: "（待機中）", running: "中", paused: "（一時停止中）" };
const buttonLabels = { idle: "開始", running: "一時停止", paused: "再開" };
const storageErrors = {
  corrupt: "保存データが壊れているため復元できません。この画面での変更は保存されません。",
  unsupported: "保存データの形式に対応していません。この画面での変更は保存されません。",
  unavailable: "ブラウザーの保存領域を利用できません。この画面での変更は保存されません。",
  saveFailed: "変更を保存できませんでした。再読み込みすると最新の状態を失う場合があります。",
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
const settingsForm = document.getElementById("settings-form");
const saveSettingsButton = document.getElementById("save-settings");
const settingsStatus = document.getElementById("settings-status");
const soundEnabled = document.getElementById("sound-enabled");
const desktopEnabled = document.getElementById("desktop-enabled");
const notificationStatus = document.getElementById("notification-status");

const storage = {
  getItem: (key) => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
};
const restored = loadState(storage);
let state = restored.status === "loaded" ? restored.state : createState();
let revision = restored.status === "loaded" ? restored.revision : 0;
showStorageStatus(restored.status);

const NotificationApi = typeof window.Notification === "function" ? window.Notification : null;
const chime = createChime(window.AudioContext);
let preferences = loadPreferences(storage);

function showStorageStatus(status) {
  storageMessage.textContent = storageErrors[status] ?? "";
}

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
  const totalSeconds = timer.durationMs / 1000;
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

function announce(action, previous) {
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

function notify(notice) {
  if (preferences.sound) chime.play();
  if (!preferences.desktop || NotificationApi?.permission !== "granted") return;
  try {
    // 複数タブで同じセッションの通知が重ならないよう、セッションIDをタグにする。
    new NotificationApi(notice.title, { body: notice.body, tag: `pomodoro-${notice.sessionId}`, lang: "ja" });
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    notificationStatus.textContent = "このブラウザーではページからブラウザー通知を表示できません。";
  }
}

function update(action, change = (current, nowMs) => transition(current, action, nowMs)) {
  const nowMs = Date.now();
  const before = state;
  const result = commit(storage, { state, revision }, change, nowMs);
  ({ state, revision } = result.current);
  const { previous } = result;
  showStorageStatus(result.storageStatus);
  render(nowMs);
  if (before.settings !== state.settings) fillSettingsForm();
  if (state === previous) return;

  announce(action, previous);
  const notice = completionNotice(previous, state, nowMs);
  if (notice) notify(notice);
}

function setPreferences(changes) {
  preferences = { ...preferences, ...changes };
  if (!savePreferences(storage, preferences)) {
    notificationStatus.textContent = "通知の設定を保存できませんでした。再読み込みすると元に戻ります。";
  }
}

function initializeNotifications() {
  soundEnabled.checked = preferences.sound;
  soundEnabled.disabled = !chime.supported;
  if (!chime.supported) notificationStatus.textContent = "このブラウザーは通知音に対応していません。";

  if (!NotificationApi) {
    desktopEnabled.disabled = true;
    if (preferences.desktop) setPreferences({ desktop: false });
    notificationStatus.textContent = "このブラウザーはブラウザー通知に対応していません。";
    return;
  }
  if (preferences.desktop && NotificationApi.permission !== "granted") {
    setPreferences({ desktop: false });
    notificationStatus.textContent = "ブラウザー通知が許可されていないため、通知を表示できません。";
  }
  desktopEnabled.checked = preferences.desktop;
  desktopEnabled.disabled = false;
}

soundEnabled.addEventListener("change", () => {
  setPreferences({ sound: soundEnabled.checked });
  if (soundEnabled.checked) chime.prepare();
});

desktopEnabled.addEventListener("change", async () => {
  if (!desktopEnabled.checked) {
    setPreferences({ desktop: false });
    return;
  }
  // 通知の許可は、利用者がオンにしたときにだけ求める。
  const permission = NotificationApi.permission === "default"
    ? await NotificationApi.requestPermission()
    : NotificationApi.permission;
  if (permission !== "granted") {
    desktopEnabled.checked = false;
    setPreferences({ desktop: false });
    notificationStatus.textContent = "ブラウザー通知が許可されていません。ブラウザーの設定で通知を許可すると利用できます。";
    return;
  }
  notificationStatus.textContent = "";
  setPreferences({ desktop: true });
});

function fillSettingsForm() {
  for (const field of Object.keys(settingLimits)) {
    settingsForm.elements[field].value = String(state.settings[field]);
  }
}

function showSettingsErrors(errors) {
  for (const field of Object.keys(settingLimits)) {
    const input = settingsForm.elements[field];
    const message = errors[field] ?? "";
    document.getElementById(`${field}-error`).textContent = message;
    if (message) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }
}

settingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const values = Object.fromEntries(
    Object.keys(settingLimits).map((field) => [field, settingsForm.elements[field].value]),
  );
  const result = parseSettings(values);
  if (result.errors) {
    showSettingsErrors(result.errors);
    settingsStatus.textContent = "";
    settingsForm.elements[Object.keys(result.errors)[0]].focus();
    return;
  }

  showSettingsErrors({});
  update("settings", (current, nowMs) => updateSettings(
    transition(current, "tick", nowMs),
    result.settings,
  ));
  settingsStatus.textContent = state.timer.status === "idle"
    ? "設定を保存しました。"
    : "設定を保存しました。現在のセッションには反映されず、次のセッションから反映されます。";
});

toggle.addEventListener("click", () => {
  if (preferences.sound) chime.prepare();
  update(state.timer.status === "running" ? "pause" : "start");
});
reset.addEventListener("click", () => update("reset"));
// 他のタブでの保存を検知し、通知や読み上げをせずに最新の状態を表示する。
window.addEventListener("storage", (event) => {
  if (event.key !== null && !isSnapshotKey(event.key)) return;
  const before = state;
  const result = receive(storage, { state, revision });
  ({ state, revision } = result.current);
  showStorageStatus(result.storageStatus);
  render(Date.now());
  if (before.settings !== state.settings) fillSettingsForm();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) update("tick");
});

fillSettingsForm();
update("tick");
initializeNotifications();
toggle.disabled = false;
reset.disabled = false;
saveSettingsButton.disabled = false;
window.setInterval(() => update("tick"), 250);
