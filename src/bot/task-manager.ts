import crypto from 'node:crypto';
import type { ActionResult, TaskSnapshot } from '../types.js';

export type TaskRunner<T = unknown> = (signal: AbortSignal) => Promise<ActionResult<T>>;

interface RunningTask {
  snapshot: TaskSnapshot;
  controller: AbortController;
}

/**
 * Deterministic single-active-action task coordinator inspired by mc_aiplayer.
 * Ensures mutually exclusive physical tasks (mining, pathfinding, building, combat)
 * cleanly interrupt prior tasks rather than fighting over movement controls.
 */
export class TaskManager {
  private current: RunningTask | null = null;
  private history: TaskSnapshot[] = [];
  private readonly maxHistory = 30;
  private onComplete?: (snapshot: TaskSnapshot, result: ActionResult) => void;

  setCompletionListener(listener: (snapshot: TaskSnapshot, result: ActionResult) => void): void {
    this.onComplete = listener;
  }

  getActiveTask(): TaskSnapshot | null {
    return this.current ? { ...this.current.snapshot } : null;
  }

  getRecentHistory(limit = 10): TaskSnapshot[] {
    return this.history.slice(-Math.max(1, limit));
  }

  cancelActive(reason = 'Cancelled by new instruction'): boolean {
    if (!this.current) return false;
    const active = this.current;
    active.snapshot.status = 'cancelled';
    active.snapshot.finishedAt = Date.now();
    active.snapshot.detail = reason;
    active.controller.abort(new Error(reason));
    this.recordHistory(active.snapshot);
    this.current = null;
    return true;
  }

  async runExclusive<T = unknown>(
    name: string,
    runner: TaskRunner<T>,
    options: { interruptExisting?: boolean; timeoutMs?: number } = {}
  ): Promise<ActionResult<T>> {
    const { interruptExisting = true, timeoutMs = 120_000 } = options;

    if (this.current) {
      if (!interruptExisting) {
        return {
          ok: false,
          message: `Another task "${this.current.snapshot.name}" is already running. Stop it first or allow interruption.`,
          errorCode: 'TASK_BUSY',
        };
      }
      this.cancelActive(`Interrupted by ${name}`);
    }

    const controller = new AbortController();
    const snapshot: TaskSnapshot = {
      id: crypto.randomUUID().slice(0, 8),
      name,
      status: 'running',
      startedAt: Date.now(),
    };
    const running: RunningTask = { snapshot, controller };
    this.current = running;

    let timeoutHandle: NodeJS.Timeout | undefined;
    if (timeoutMs > 0) {
      timeoutHandle = setTimeout(() => {
        if (this.current === running) {
          controller.abort(new Error(`Task "${name}" timed out after ${timeoutMs}ms`));
        }
      }, timeoutMs);
    }

    try {
      const result = await runner(controller.signal);
      if (this.current === running) {
        snapshot.status = controller.signal.aborted
          ? 'cancelled'
          : result.ok
            ? 'completed'
            : 'failed';
        snapshot.finishedAt = Date.now();
        snapshot.detail = result.message;
        this.recordHistory(snapshot);
        this.current = null;
        this.onComplete?.({ ...snapshot }, result);
      }
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const result: ActionResult<T> = {
        ok: false,
        message: controller.signal.aborted ? `Task "${name}" interrupted: ${message}` : `Task "${name}" failed: ${message}`,
        errorCode: controller.signal.aborted ? 'TASK_CANCELLED' : 'TASK_ERROR',
      };
      if (this.current === running) {
        snapshot.status = controller.signal.aborted ? 'cancelled' : 'failed';
        snapshot.finishedAt = Date.now();
        snapshot.detail = result.message;
        this.recordHistory(snapshot);
        this.current = null;
        this.onComplete?.({ ...snapshot }, result);
      }
      return result;
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  }

  private recordHistory(snapshot: TaskSnapshot): void {
    this.history.push({ ...snapshot });
    if (this.history.length > this.maxHistory) {
      this.history.splice(0, this.history.length - this.maxHistory);
    }
  }
}
