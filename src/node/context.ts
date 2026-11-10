import type { ExecutionContext, Tracing } from '@cloudflare/workers-types';

export class LocalExecutionContext implements ExecutionContext {
  private readonly pending = new Set<Promise<unknown>>();
  readonly props: unknown = {};
  readonly tracing: Tracing = {} as unknown as Tracing;

  waitUntil(promise: Promise<unknown>): void {
    const tracked: Promise<unknown> = Promise.resolve(promise)
      .catch((err: unknown) => {
        console.error('[LocalExecutionContext] background task error:', err);
      })
      .finally(() => {
        this.pending.delete(tracked);
      });

    this.pending.add(tracked);
  }

  passThroughOnException(): void {
    // No-op for local Node environment
  }

  async drain(timeoutMs: number = 5000): Promise<void> {
    if (this.pending.size === 0) {
      return;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    });

    try {
      await Promise.race([Promise.allSettled(Array.from(this.pending)), timeoutPromise]);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  get pendingCount(): number {
    return this.pending.size;
  }
}
