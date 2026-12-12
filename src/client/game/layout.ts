export interface Grid {
  cols: number;
  rows: number;
  tileW: number;
  tileH: number;
}

/** The Meet-style grid: the column count that gives the largest tiles of the given aspect. */
export function bestGrid(count: number, width: number, height: number, aspect = 16 / 9, gap = 8): Grid {
  let best: Grid = { cols: 1, rows: count, tileW: 0, tileH: 0 };
  for (let cols = 1; cols <= Math.max(1, count); cols++) {
    const rows = Math.ceil(count / cols);
    const w = Math.min((width - gap * (cols - 1)) / cols, ((height - gap * (rows - 1)) / rows) * aspect);
    if (w > best.tileW) best = { cols, rows, tileW: Math.floor(w), tileH: Math.floor(w / aspect) };
  }
  return best;
}
