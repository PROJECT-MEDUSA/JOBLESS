/** 4-connected components (4-neighbourhood only, row-major order, deterministic). */
export function components4(grid: Uint8Array, pred: (v: number) => boolean, limit = Infinity): number[][] {
  const G = 16;
  const N = G * G;
  const seen = new Uint8Array(N);
  const out: number[][] = [];
  const isOn = (i: number): boolean => {
    if (i < 0 || i >= N) return false;
    if (seen[i] !== 0) return false;
    const v = Number(grid[i]);
    return pred(v) === true;
  };
  for (let start = 0; start < N; start++) {
    if (!isOn(start)) continue;
    const comp: number[] = [];
    const queue: number[] = [start];
    seen[start] = 1;
    for (let qi = 0; qi < queue.length; qi++) {
      const cur = Number(queue[qi]);
      comp.push(cur);
      const x = cur - Math.floor(cur / G) * G;
      const y = (cur - x) / G;
      const a = x > 0 ? cur - 1 : -1;
      const b = x < G - 1 ? cur + 1 : -1;
      const c = y > 0 ? cur - G : -1;
      const d = y < G - 1 ? cur + G : -1;
      if (isOn(a)) { seen[a] = 1; queue.push(a); }
      if (isOn(b)) { seen[b] = 1; queue.push(b); }
      if (isOn(c)) { seen[c] = 1; queue.push(c); }
      if (isOn(d)) { seen[d] = 1; queue.push(d); }
    }
    comp.sort((m, n) => m - n);
    out.push(comp);
    if (out.length >= limit) break;
  }
  return out;
}
