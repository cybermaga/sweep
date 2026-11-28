// Auto-VOX gate for hands-free radio monitoring (pure logic, unit-tested in tests/js/vox.test.cjs).
// Opens after the level stays above THRESH for OPEN_MS (speech, not a click), closes after CLOSE_MS of silence
// (the steward released the PTT key). MAX_S caps a single utterance.
export const VOX = { THRESH: 0.018, OPEN_MS: 180, CLOSE_MS: 1150, MAX_S: 40 };

export class VoxGate {
  constructor(cfg = {}) { this.cfg = { ...VOX, ...cfg }; this.reset(); }
  reset() { this.open = false; this.above = 0; this.silent = 0; this.len = 0; }
  // rms of one audio block, dt = block duration in seconds; returns 'start' | 'stop' | null
  feed(rms, dt) {
    const c = this.cfg, loud = rms > c.THRESH;
    if (!this.open) {
      this.above = loud ? this.above + dt : 0;
      if (this.above * 1000 >= c.OPEN_MS) { this.open = true; this.silent = 0; this.len = this.above; return 'start'; }
      return null;
    }
    this.len += dt; this.silent = loud ? 0 : this.silent + dt;
    if (this.silent * 1000 >= c.CLOSE_MS || this.len >= c.MAX_S) { this.open = false; this.above = 0; return 'stop'; }
    return null;
  }
}
