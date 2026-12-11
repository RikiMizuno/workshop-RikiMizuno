export function summarizeProgress(history, dayStart, nextDayStart) {
  let completed = 0;
  let focusTimeMs = 0;
  for (const { completedAt, durationMs } of history) {
    if (completedAt >= dayStart && completedAt < nextDayStart) {
      completed += 1;
      focusTimeMs += durationMs;
    }
  }
  return { completed, focusTimeMs };
}
