const minute = 60_000;

export const settingLimits = Object.freeze({
  workMinutes: Object.freeze({ min: 1, max: 60, label: "作業時間" }),
  shortBreakMinutes: Object.freeze({ min: 1, max: 30, label: "短い休憩" }),
  longBreakMinutes: Object.freeze({ min: 1, max: 60, label: "長い休憩" }),
  longBreakInterval: Object.freeze({ min: 2, max: 8, label: "長い休憩までの作業回数" }),
});

export const defaultSettings = Object.freeze({
  workMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  longBreakInterval: 4,
});

const minutesFieldByKind = Object.freeze({
  work: "workMinutes",
  shortBreak: "shortBreakMinutes",
  longBreak: "longBreakMinutes",
});

export function isSessionKind(kind) {
  return typeof kind === "string" && Object.hasOwn(minutesFieldByKind, kind);
}

export function sessionDuration(settings, kind) {
  return settings[minutesFieldByKind[kind]] * minute;
}

export function isValidDuration(kind, durationMs) {
  const { min, max } = settingLimits[minutesFieldByKind[kind]];
  return Number.isSafeInteger(durationMs) && durationMs % minute === 0
    && durationMs >= min * minute && durationMs <= max * minute;
}

export function isValidSettings(settings) {
  if (settings === null || typeof settings !== "object" || Array.isArray(settings)) return false;
  const fields = Object.keys(settingLimits);
  if (Object.keys(settings).length !== fields.length) return false;
  return fields.every((field) => {
    const value = settings[field];
    const { min, max } = settingLimits[field];
    return Number.isInteger(value) && value >= min && value <= max;
  });
}

// 入力欄の文字列を検証し、正しければ設定を、誤りがあれば項目ごとのエラーを返す。
export function parseSettings(values) {
  const settings = {};
  const errors = {};
  for (const [field, { min, max, label }] of Object.entries(settingLimits)) {
    const text = String(values[field] ?? "").trim();
    const value = /^\d+$/.test(text) ? Number(text) : Number.NaN;
    if (Number.isInteger(value) && value >= min && value <= max) {
      settings[field] = value;
    } else {
      errors[field] = `${label}は${min}〜${max}の整数で入力してください。`;
    }
  }
  return Object.keys(errors).length > 0 ? { errors } : { settings };
}
