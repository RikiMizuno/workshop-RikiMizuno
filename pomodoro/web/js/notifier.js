const sessionLabels = Object.freeze({ work: "作業", shortBreak: "短い休憩", longBreak: "長い休憩" });
const preferencesKey = "pomodoro.notifications";

// バックグラウンドのタブではタイマーが最大1分程度遅れるため、それより長い猶予を設ける。
export const staleCompletionMs = 2 * 60_000;

export const defaultPreferences = Object.freeze({ sound: true, desktop: false });

// 実行中のセッションがこの更新で完了した場合だけ、通知内容を返す。
export function completionNotice(previous, next, nowMs) {
  const { timer } = previous;
  if (timer.status !== "running" || next.timer.sessionId === timer.sessionId) return null;
  // ページを閉じている間に完了していたセッションは、再表示時に通知しない。
  if (nowMs - timer.endsAt > staleCompletionMs) return null;
  return {
    sessionId: timer.sessionId,
    title: `${sessionLabels[timer.kind]}が完了しました`,
    body: `次は${sessionLabels[next.timer.kind]}です。`,
  };
}

function isStorageError(error) {
  return error instanceof DOMException
    && (error.name === "SecurityError" || error.name === "QuotaExceededError");
}

export function loadPreferences(storage) {
  let data;
  try {
    data = storage.getItem(preferencesKey);
  } catch (error) {
    if (!isStorageError(error)) throw error;
    return { ...defaultPreferences };
  }
  if (data === null) return { ...defaultPreferences };

  let preferences;
  try {
    preferences = JSON.parse(data);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return { ...defaultPreferences };
  }
  if (preferences === null || typeof preferences !== "object"
      || typeof preferences.sound !== "boolean" || typeof preferences.desktop !== "boolean") {
    return { ...defaultPreferences };
  }
  return { sound: preferences.sound, desktop: preferences.desktop };
}

export function savePreferences(storage, { sound, desktop }) {
  try {
    storage.setItem(preferencesKey, JSON.stringify({ sound, desktop }));
  } catch (error) {
    if (!isStorageError(error)) throw error;
    return false;
  }
  return true;
}

export function createChime(AudioContextClass) {
  const supported = typeof AudioContextClass === "function";
  let context = null;

  // ブラウザーの自動再生制限があるため、利用者の操作時に再生の準備をする。
  function prepare() {
    if (!supported) return;
    context ??= new AudioContextClass();
    if (context.state === "suspended") {
      context.resume().catch((error) => {
        if (!(error instanceof DOMException)) throw error;
      });
    }
  }

  function play() {
    prepare();
    if (!context) return;
    const start = context.currentTime;
    for (const [offset, frequency] of [[0, 880], [0.25, 660]]) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start + offset);
      gain.gain.exponentialRampToValueAtTime(0.2, start + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.2);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start + offset);
      oscillator.stop(start + offset + 0.22);
    }
  }

  return { supported, prepare, play };
}
