import {
  defaultSettings,
  isSessionKind,
  isValidDuration,
  isValidSettings,
  sessionDuration,
  settingLimits,
} from "./settings.js";

const storageKey = "pomodoro.snapshot";
const version = 3;
const legacyLongBreakInterval = 4;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPositiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function isTimestamp(value) {
  return isPositiveInteger(value) && Number.isFinite(new Date(value).getTime());
}

function isValidTimer(timer, settings) {
  if (!isRecord(timer) || !isPositiveInteger(timer.sessionId) || !isSessionKind(timer.kind)
      || !isValidDuration(timer.kind, timer.durationMs)
      || !isPositiveInteger(timer.remainingMs) || timer.remainingMs > timer.durationMs) {
    return false;
  }

  switch (timer.status) {
    case "idle":
      return timer.endsAt === null && timer.remainingMs === timer.durationMs
        && timer.durationMs === sessionDuration(settings, timer.kind);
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
        || !isTimestamp(entry.completedAt) || !isValidDuration("work", entry.durationMs)) {
      return false;
    }
    previousId = entry.sessionId;
  }
  return true;
}

function isValidState({ settings, cycleCount, timer, history }) {
  return isValidSettings(settings)
    && Number.isInteger(cycleCount) && cycleCount >= 0
    && cycleCount < settingLimits.longBreakInterval.max
    && isValidTimer(timer, settings) && isValidHistory(history, timer?.sessionId);
}

// バージョン1は時間が固定だったため、初期値の設定と完了数から回数を補う。
function migrateFromVersion1({ timer, history }) {
  if (!isRecord(timer) || !isSessionKind(timer.kind) || !Array.isArray(history)) return null;
  return {
    settings: defaultSettings,
    cycleCount: history.length % legacyLongBreakInterval,
    timer: { ...timer, durationMs: sessionDuration(defaultSettings, timer.kind) },
    history,
  };
}

function migrateFromVersion2({ settings, cycleCount, timer, history }) {
  return { settings, cycleCount, timer, history };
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

  let state;
  let revision = 0;
  if (snapshot.version === 1) {
    state = migrateFromVersion1(snapshot);
  } else if (snapshot.version === 2) {
    state = migrateFromVersion2(snapshot);
  } else if (snapshot.version === version) {
    const { settings, cycleCount, timer, history } = snapshot;
    state = { settings, cycleCount, timer, history };
    revision = snapshot.revision;
  } else {
    return { status: "unsupported" };
  }
  if (state === null || !Number.isSafeInteger(revision) || revision < 0 || !isValidState(state)) {
    return { status: "corrupt" };
  }
  return { status: "loaded", state, revision };
}

export function isSnapshotKey(key) {
  return key === storageKey;
}

export function saveState(storage, { settings, cycleCount, timer, history }, revision) {
  const data = JSON.stringify({ version, revision, settings, cycleCount, timer, history });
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
