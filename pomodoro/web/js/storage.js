import { sessionDurations } from "./timer.js";

const storageKey = "pomodoro.snapshot";
const version = 1;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPositiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function isTimestamp(value) {
  return isPositiveInteger(value) && Number.isFinite(new Date(value).getTime());
}

function isValidTimer(timer) {
  if (!isRecord(timer) || !isPositiveInteger(timer.sessionId)
      || typeof timer.kind !== "string" || !Object.hasOwn(sessionDurations, timer.kind)
      || !isPositiveInteger(timer.remainingMs)
      || timer.remainingMs > sessionDurations[timer.kind]) {
    return false;
  }

  switch (timer.status) {
    case "idle":
      return timer.endsAt === null && timer.remainingMs === sessionDurations[timer.kind];
    case "paused":
      return timer.endsAt === null;
    case "running":
      return isTimestamp(timer.endsAt);
    default:
      return false;
  }
}

function isValidHistory(history, currentSessionId) {
  if (!Array.isArray(history)) return false;
  let previousId = 0;
  for (const entry of history) {
    // IDの昇順と現在のセッションより前であることを検証し、二重計上を防ぐ。
    if (!isRecord(entry) || !isPositiveInteger(entry.sessionId)
        || entry.sessionId <= previousId || entry.sessionId >= currentSessionId
        || !isTimestamp(entry.completedAt) || entry.durationMs !== sessionDurations.work) {
      return false;
    }
    previousId = entry.sessionId;
  }
  return true;
}

function isStorageAccessError(error) {
  return error instanceof DOMException && error.name === "SecurityError";
}

export function loadState(storage) {
  let data;
  try {
    data = storage.getItem(storageKey);
  } catch (error) {
    if (!isStorageAccessError(error)) throw error;
    return { status: "unavailable" };
  }
  if (data === null) return { status: "empty" };

  let snapshot;
  try {
    snapshot = JSON.parse(data);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return { status: "corrupt" };
  }
  if (!isRecord(snapshot) || !isPositiveInteger(snapshot.version)) return { status: "corrupt" };
  if (snapshot.version !== version) return { status: "unsupported" };

  const { timer, history } = snapshot;
  if (!isValidTimer(timer) || !isValidHistory(history, timer.sessionId)) {
    return { status: "corrupt" };
  }
  return { status: "loaded", state: { timer, history } };
}

export function saveState(storage, { timer, history }) {
  const data = JSON.stringify({ version, timer, history });
  try {
    storage.setItem(storageKey, data);
  } catch (error) {
    if (!isStorageAccessError(error)
        && !(error instanceof DOMException && error.name === "QuotaExceededError")) {
      throw error;
    }
    return false;
  }
  return true;
}
