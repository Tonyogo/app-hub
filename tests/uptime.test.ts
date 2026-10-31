import { describe, it, expect, beforeEach } from 'vitest';
import { calculateUptime, resetIsolateStartTime } from '../src/routes/adminRoutes';
import { formatUptime } from '../ui/src/utils/chartHelpers';

describe('Uptime Calculation & Formatting', () => {
  beforeEach(() => {
    resetIsolateStartTime();
  });

  describe('calculateUptime', () => {
    it('calculates consistent uptime across isolates using CF_VERSION_METADATA timestamp', () => {
      const deployedAtStr = '2026-10-31T10:00:00.000Z';
      const now = Date.parse('2026-10-31T11:01:05.000Z'); // 3665 seconds later

      const uptime = calculateUptime(now, deployedAtStr);
      expect(uptime).toBe(3665);
    });

    it('falls back to lazy isolateStartTime on first request when CF_VERSION_METADATA is absent', () => {
      const firstReqTime = 1730373600000;
      const firstUptime = calculateUptime(firstReqTime);
      expect(firstUptime).toBe(1);

      const secondReqTime = firstReqTime + 15000;
      const secondUptime = calculateUptime(secondReqTime);
      expect(secondUptime).toBe(15);

      const thirdReqTime = firstReqTime + 7200000;
      const thirdUptime = calculateUptime(thirdReqTime);
      expect(thirdUptime).toBe(7200);
    });

    it('never calculates 20000+ days because it never evaluates at module-level epoch 0', () => {
      const now = 1730373600000;
      calculateUptime(now);
      const laterUptime = calculateUptime(now + 100000);
      expect(laterUptime).toBe(100);
      expect(laterUptime).toBeLessThan(86400);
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
