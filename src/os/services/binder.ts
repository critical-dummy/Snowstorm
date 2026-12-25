/**
 * Snowstrom OS Binder IPC Dispatcher (servicemanager)
 *
 * Tracks registered system services and logs real IPC transactions so
 * `service list` and `dumpsys` reflect genuine inter-service calls.
 */

import type { BinderTransaction } from '../types';

export type BinderHandler = (code: string, payload?: unknown) => unknown;

export class BinderBus {
  private readonly services = new Map<string, BinderHandler>();
  private txSeq = 1;
  private txLog: BinderTransaction[] = [];

  public registerService(name: string, handler: BinderHandler): void {
    this.services.set(name, handler);
  }

  public listServices(): string[] {
    return Array.from(this.services.keys()).sort();
  }

  public transact(
    caller: string,
    service: string,
    code: string,
    payload?: unknown,
    summary = 'ok',
  ): { ok: boolean; value: unknown } {
    const handler = this.services.get(service);
    if (!handler) {
      this.record(caller, service, code, false, 'service not found');
      return { ok: false, value: null };
    }
    try {
      const value = handler(code, payload);
      this.record(caller, service, code, true, summary);
      return { ok: true, value };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.record(caller, service, code, false, msg);
      return { ok: false, value: null };
    }
  }

  private record(caller: string, service: string, code: string, ok: boolean, summary: string): void {
    this.txLog.push({
      txId: this.txSeq++,
      timestampMs: Date.now(),
      caller,
      service,
      code,
      ok,
      summary,
    });
    if (this.txLog.length > 60) {
      this.txLog.shift();
    }
  }

  public getTotalCount(): number {
    return this.txSeq - 1;
  }

  public getRecentTransactions(limit = 20): BinderTransaction[] {
    return this.txLog.slice(-limit);
  }

  public reset(): void {
    this.txSeq = 1;
    this.txLog = [];
  }
}
