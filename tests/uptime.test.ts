import { describe, it, expect, beforeEach } from 'vitest';
import { calculateUptime, resetIsolateStartTime } from '../src/routes/adminRoutes';
import { formatUptime } from '../ui/src/utils/chartHelpers';

describe('Uptime Calculation & Formatting', () => {
  beforeEach(() => {
    resetIsolateStartTime();
  });

  describe('calculateUptime', () => {
    it('initializes isolateStartTime on first request and increments accurately', () => {
      const firstReqTime = 1730373600000;
      // First request initializes isolateStartTime
      const firstUptime = calculateUptime(firstReqTime);
      expect(firstUptime).toBe(1);

      // Subsequent request 15 seconds later
      const secondReqTime = firstReqTime + 15000;
      const secondUptime = calculateUptime(secondReqTime);
      expect(secondUptime).toBe(15);

      // Subsequent request 2 hours later
      const thirdReqTime = firstReqTime + 7200000;
      const thirdUptime = calculateUptime(thirdReqTime);
      expect(thirdUptime).toBe(7200);
    });

    it('never calculates 20000+ days because it never evaluates at module-level epoch 0', () => {
      const now = 1730373600000;
      const uptime = calculateUptime(now);
      // Even after 100 seconds
      const laterUptime = calculateUptime(now + 100000);
      expect(laterUptime).toBe(100);
      expect(laterUptime).toBeLessThan(86400); // Definitely not 20000+ days!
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
