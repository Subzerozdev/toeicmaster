// Thuật toán lặp lại ngắt quãng (biến thể SM-2, bước đầu ngắn hơn cho người luyện thi gấp).
// grade: 1 = quên, 2 = khó, 3 = tốt, 4 = dễ
const DAY = 86400000;
const MIN = 60000;
const MAX_INTERVAL = 90; // ngày — kỳ thi gần nên không cho giãn quá xa

export function schedule(p, grade, now) {
  let { ease = 2.5, interval = 0, reps = 0, lapses = 0 } = p || {};

  if (grade === 1) {
    lapses += 1;
    reps = 0;
    ease = Math.max(1.3, ease - 0.2);
    interval = 0;
    return { ease, interval, reps, lapses, due: now + 10 * MIN };
  }

  if (reps === 0) {
    interval = grade === 2 ? 0.5 : grade === 3 ? 1 : 3;
  } else if (reps === 1) {
    interval = grade === 2 ? 2 : grade === 3 ? 3 : 6;
  } else {
    const mult = grade === 2 ? 1.2 : grade === 3 ? ease : ease * 1.3;
    interval = Math.max(interval, 1) * mult;
  }
  if (grade === 2) ease = Math.max(1.3, ease - 0.15);
  if (grade === 4) ease = Math.min(3.0, ease + 0.15);
  interval = Math.min(MAX_INTERVAL, Math.round(interval * 100) / 100);
  reps += 1;
  return { ease, interval, reps, lapses, due: now + interval * DAY };
}
