import { defaultSettings, sessionDuration } from "./settings.js";

function idleTimer(sessionId, kind, settings) {
  const durationMs = sessionDuration(settings, kind);
  return {
    sessionId,
    kind,
    status: "idle",
    endsAt: null,
    durationMs,
    remainingMs: durationMs,
  };
}

export function createState(settings = defaultSettings) {
  return { settings, cycleCount: 0, timer: idleTimer(1, "work", settings), history: [] };
}

export function remainingTime(timer, nowMs) {
  if (timer.status !== "running") return timer.remainingMs;
  return Math.max(0, Math.min(timer.remainingMs, timer.endsAt - nowMs));
}

function complete(state) {
  const { timer, settings } = state;
  const nextId = timer.sessionId + 1;
  if (timer.kind !== "work") {
    return { ...state, timer: idleTimer(nextId, "work", settings) };
  }

  // 回数を減らす設定変更があっても、それまでの完了数を引き継いで判定する。
  const count = state.cycleCount + 1;
  const isLongBreak = count >= settings.longBreakInterval;
  return {
    ...state,
    cycleCount: isLongBreak ? 0 : count,
    timer: idleTimer(nextId, isLongBreak ? "longBreak" : "shortBreak", settings),
    history: [...state.history, {
      sessionId: timer.sessionId,
      completedAt: timer.endsAt,
      durationMs: timer.durationMs,
    }],
  };
}

// 待機中のセッションにはすぐ反映し、実行中・一時停止中のセッションは次から反映する。
export function updateSettings(state, settings) {
  const { timer } = state;
  return {
    ...state,
    settings,
    timer: timer.status === "idle" ? idleTimer(timer.sessionId, timer.kind, settings) : timer,
  };
}

export function transition(state, action, nowMs) {
  const { timer } = state;
  // 表示更新が遅れた場合も、操作より先に終了したセッションを確定する。
  if (timer.status === "running" && nowMs >= timer.endsAt) {
    return complete(state);
  }

  switch (action) {
    case "start":
      if (timer.status === "running") return state;
      return {
        ...state,
        timer: { ...timer, status: "running", endsAt: nowMs + timer.remainingMs },
      };
    case "pause":
      if (timer.status !== "running") return state;
      return {
        ...state,
        timer: {
          ...timer,
          status: "paused",
          endsAt: null,
          remainingMs: remainingTime(timer, nowMs),
        },
      };
    case "reset":
      if (timer.status === "idle") return state;
      return { ...state, timer: idleTimer(timer.sessionId, timer.kind, state.settings) };
    case "tick":
      return state;
    default:
      throw new Error(`Unknown timer action: ${action}`);
  }
}
