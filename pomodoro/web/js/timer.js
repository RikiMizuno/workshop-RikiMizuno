export const sessionDurations = Object.freeze({
  work: 25 * 60_000,
  shortBreak: 5 * 60_000,
  longBreak: 15 * 60_000,
});

const workSessionsPerCycle = 4;

function idleTimer(sessionId, kind) {
  return {
    sessionId,
    kind,
    status: "idle",
    endsAt: null,
    remainingMs: sessionDurations[kind],
  };
}

export function createState() {
  return { timer: idleTimer(1, "work"), history: [] };
}

export function remainingTime(timer, nowMs) {
  if (timer.status !== "running") return timer.remainingMs;
  return Math.max(0, Math.min(timer.remainingMs, timer.endsAt - nowMs));
}

function complete({ timer, history }) {
  const nextId = timer.sessionId + 1;
  if (timer.kind !== "work") {
    return { timer: idleTimer(nextId, "work"), history };
  }

  const isLongBreak = (history.length + 1) % workSessionsPerCycle === 0;
  return {
    timer: idleTimer(nextId, isLongBreak ? "longBreak" : "shortBreak"),
    history: [...history, {
      sessionId: timer.sessionId,
      completedAt: timer.endsAt,
      durationMs: sessionDurations.work,
    }],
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
      return {
        ...state,
        timer: idleTimer(timer.sessionId, timer.kind),
      };
    case "tick":
      return state;
    default:
      throw new Error(`Unknown timer action: ${action}`);
  }
}
