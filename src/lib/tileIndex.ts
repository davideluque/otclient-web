/** Both map sources use row-major order to paint overlapping tiles. */
export class TileIndex<T extends { x: number; y: number; z: number }> {
  private floors = new Map<number, Map<number, Map<number, T>>>();
  private count = 0;

  get size(): number { return this.count; }

  row(y: number, z: number): ReadonlyMap<number, T> | undefined {
    return this.floors.get(z)?.get(y);
  }

  get(x: number, y: number, z: number): T | undefined {
    return this.row(y, z)?.get(x);
  }

  set(tile: T): void {
    let floor = this.floors.get(tile.z);
    if (!floor) {
      floor = new Map();
      this.floors.set(tile.z, floor);
    }
    let row = floor.get(tile.y);
    if (!row) {
      row = new Map();
      floor.set(tile.y, row);
    }
    const before = row.size;
    row.set(tile.x, tile);
    this.count += row.size - before;
  }

  delete(x: number, y: number, z: number): void {
    const floor = this.floors.get(z);
    const row = floor?.get(y);
    if (!floor || !row?.delete(x)) return;
    this.count--;
    if (!row.size) floor.delete(y);
    if (!floor.size) this.floors.delete(z);
  }

  *values(): Generator<T> {
    for (const floor of this.floors.values()) for (const row of floor.values()) yield* row.values();
  }

  *region(x1: number, y1: number, x2: number, y2: number, z: number): Generator<T> {
    const floor = this.floors.get(z);
    if (!floor) return;
    for (let y = y1; y <= y2; y++) {
      const row = floor.get(y);
      if (!row) continue;
      for (let x = x1; x <= x2; x++) {
        const tile = row.get(x);
        if (tile) yield tile;
      }
    }
  }
}
