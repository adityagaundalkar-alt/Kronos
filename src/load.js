// How much each instructor teaches, compared with their weekly maximum.
/** → { total, peak, peakWeeks: [week…], average } where `peak` is the most sessions in any one week. */
export function instructorLoad(appointments, instructorId) {
  const perWeek = new Map();
  let total = 0;
  Object.values(appointments || {}).forEach(a => {
    if (!a || a.instructorId !== instructorId) return;
    total++; perWeek.set(a.weekNum, (perWeek.get(a.weekNum) || 0) + 1);
  });
  const peak = Math.max(0, ...perWeek.values());
  return {
    total, peak,
    peakWeeks: [...perWeek].filter(([, n]) => n === peak).map(([w]) => w).sort((a, b) => a - b),
    average: perWeek.size ? total / perWeek.size : 0, // over the weeks they teach
  };
}
