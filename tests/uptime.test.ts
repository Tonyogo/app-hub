import { describe, it, expect, beforeEach } from 'vitest';
import { calculateUptime, resetIsolateStartTime } from '../src/routes/adminRoutes';
import { formatUptime } from '../ui/src/utils/chartHelpers';

describe('Uptime Calculation & Formatting', () => {
  beforeEach(() => {
    resetIsolateStartTime();
  });

  describe('calculateUptime', () => {
    it('calculates uptime accurately based on valid build timestamp', () => {
      const now = 1730373600000; // Fixed timestamp
      const buildTime = now - 3665000; // 3665 seconds ago (1h 1m 5s)

      const uptime = calculateUptime(now, buildTime);
      expect(uptime).toBe(3665);
    });

    it('safely handles slight clock skew where buildTime is slightly ahead of now', () => {
      const now = 1730373600000;
      const buildTime = now + 5000; // 5s in future

      const uptime = calculateUptime(now, buildTime);
      expect(uptime).toBe(1);
    });

    it('falls back to isolate uptime lazily initialized on request when buildTime is invalid/zero', () => {
      const firstReqTime = 1730373600000;
      // First request initializes isolateStartTime
      const firstUptime = calculateUptime(firstReqTime, 0);
      expect(firstUptime).toBe(1);

      // Subsequent request 15 seconds later
      const secondReqTime = firstReqTime + 15000;
      const secondUptime = calculateUptime(secondReqTime, 0);
      expect(secondUptime).toBe(15);
    });

    it('never calculates 20000+ days when isolate was evaluated at epoch 0', () => {
      const now = 1730373600000;
      // In Cloudflare Workers, global scope Date.now() was 0.
      // But our lazy calculateUptime will never treat isolateStartTime as 0!
      const uptime = calculateUptime(now, 0);
      expect(uptime).toBeLessThan(86400); // Definitely not 20000+ days!
    });
  });

  describe('formatUptime', () => {
    it('formats seconds, minutes, hours, and days cleanly', () => {
      expect(formatUptime(0)).toBe('0s');
      expect(formatUptime(-10)).toBe('0s');
      expect(formatUptime(45)).toBe('45s');
      expect(formatUptime(75)).toBe('1m 15s');
      expect(formatUptime(3665)).toBe('1h 1m');
      expect(formatUptime(90065)).toBe('1d 1h 1m');
    });
  });
});
