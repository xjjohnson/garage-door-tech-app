import { baseColors } from '../theme';
import { contrast } from '../lib/themeLook';

describe('Status colors stay readable in light and dark', () => {
  for (const name of ['light', 'dark'] as const) {
    const c = baseColors[name];
    it(`${name}: text on warning and stop fills, and the soft chips`, () => {
      expect(contrast(c.onWarn, c.warn)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c.onStop, c.stop)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c.stop, c.stopBg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c.warn, c.warnBg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c.muted, c.stopBg)).toBeGreaterThanOrEqual(3);
    });
  }
});
