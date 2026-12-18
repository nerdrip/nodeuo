// Limit scrypt work submitted to libuv. Leave room for filesystem and DNS
// work on the default four-thread pool. Never retain credentials in metrics.
import { RecentDurations } from './login-phases.js';

export class LoginWork {
  constructor({ concurrency = 2, maxWaiting = parseLoginMaxWaiting(process.env.UO_LOGIN_MAX_WAITING) } = {}) {
    this.concurrency = Math.max(1, Math.min(8, concurrency | 0));
    this.maxWaiting = Math.max(0, Math.min(128, maxWaiting | 0));
    this.waiting = [];
    this.active = 0;
    this.rejected = 0;
    this.cancelled = 0;
    this.completed = 0;
    this.peakWaiting = 0;
    this.peakActive = 0;
    this.lastWaitMs = 0;
    this.queueTime = new RecentDurations();
    this.serviceTime = new RecentDurations();
  }

  run(work, signal) {
    if (signal?.aborted) return Promise.resolve({ ok: false, reason: 'cancelled' });
    if (this.active >= this.concurrency && this.waiting.length >= this.maxWaiting) {
      this.rejected++;
      return Promise.resolve({ ok: false, reason: 'busy' });
    }
    return new Promise((resolve, reject) => {
      const queuedAt = performance.now();
      // A reconnect shouldn't have to wait behind its own dead socket.
      // Once started, the worker stays reserved until the job finishes.
      const cancel = () => {
        const index = this.waiting.indexOf(start);
        if (index < 0) return;
        this.waiting.splice(index, 1);
        this.cancelled++;
        resolve({ ok: false, reason: 'cancelled' });
      };
      const start = async () => {
        signal?.removeEventListener('abort', cancel);
        const startedAt = performance.now();
        this.lastWaitMs = Number((startedAt - queuedAt).toFixed(3));
        this.queueTime.add(this.lastWaitMs);
        this.peakActive = Math.max(this.peakActive, ++this.active);
        try {
          resolve(await work());
        } catch (error) {
          reject(error);
        } finally {
          this.serviceTime.add(performance.now() - startedAt);
          this.completed++;
          this.active--;
          this.waiting.shift()?.();
        }
      };
      start.queuedAt = queuedAt;
      if (this.active < this.concurrency) start();
      else {
        signal?.addEventListener('abort', cancel, { once: true });
        this.peakWaiting = Math.max(this.peakWaiting, this.waiting.push(start));
      }
    });
  }

  snapshot() {
    return {
      concurrency: this.concurrency,
      maxWaiting: this.maxWaiting,
      active: this.active,
      waiting: this.waiting.length,
      peakActive: this.peakActive,
      peakWaiting: this.peakWaiting,
      rejected: this.rejected,
      cancelled: this.cancelled,
      completed: this.completed,
      lastWaitMs: this.lastWaitMs,
      oldestWaitMs: this.waiting.length ? Math.round(performance.now() - this.waiting[0].queuedAt) : 0,
      queue: this.queueTime.snapshot(),
      service: this.serviceTime.snapshot(),
    };
  }
}

// Resolve once at queue construction. Reject malformed deployment settings
// instead of silently turning off queuing or submitting extra worker jobs.
export function parseLoginMaxWaiting(value) {
  if (value === undefined) return 64;
  if (typeof value !== 'string' || !/^\d{1,3}$/.test(value) || Number(value) > 128) {
    throw new RangeError('UO_LOGIN_MAX_WAITING must be an integer from 0 to 128.');
  }
  return Number(value);
}
