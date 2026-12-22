import type { Request, Response } from 'express';
import type { SyncEvent, SyncEventType } from '../shared/types';
import type { Store } from './db';

interface Client {
  res: Response;
  deviceId: string | null;
}

function frame(event: SyncEvent): string {
  return `id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`;
}

/**
 * Fan-out for Server-Sent Events. Every mutation is persisted first, so a client
 * that was offline can resume from its Last-Event-ID without losing changes.
 */
export class SyncHub {
  private readonly clients = new Map<number, Client>();
  private nextClientId = 1;
  private heartbeat: NodeJS.Timeout;
  private published = 0;
  private closed = false;

  constructor(private readonly store: Store, intervalMs = 20_000) {
    this.heartbeat = setInterval(() => {
      for (const client of this.clients.values()) {
        try {
          client.res.write(': keep-alive\n\n');
        } catch {
          // The close handler cleans up broken connections.
        }
      }
    }, intervalMs);
    this.heartbeat.unref?.();
  }

  get clientCount(): number {
    return this.clients.size;
  }

  connect(req: Request, res: Response, sinceId: number | null): void {
    if (this.closed) {
      res.status(503).end();
      return;
    }
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write('retry: 3000\n\n');

    const id = this.nextClientId++;
    const deviceId = (res.locals.deviceId as string | undefined) ?? null;
    // Register before replaying so no event published during replay can slip through.
    this.clients.set(id, { res, deviceId });
    const start = sinceId ?? this.store.latestEventId();
    if (sinceId !== null) {
      // Replay every retained event after the cursor, not just the first page:
      // the ring keeps 3000 events while a client can easily miss hundreds.
      const batchSize = 500;
      let cursor = start;
      let writable = true;
      while (writable) {
        const events = this.store.listEventsAfter(cursor, batchSize);
        if (events.length === 0) break;
        for (const event of events) {
          try {
            res.write(frame(event));
          } catch {
            writable = false;
            break;
          }
          cursor = event.id;
        }
        if (events.length < batchSize) break;
      }
    }
    const cleanup = () => {
      this.clients.delete(id);
    };
    req.on('close', cleanup);
    req.on('aborted', cleanup);
    res.on('error', cleanup);
  }

  publish(
    type: SyncEventType,
    bookId: string | null,
    deviceId: string | null,
    payload: Record<string, unknown>,
  ): SyncEvent {
    const event = this.store.recordEvent(type, bookId, deviceId, payload);
    this.published++;
    if (this.published % 100 === 0) {
      try {
        this.store.pruneEvents(3000);
      } catch {
        // Pruning is housekeeping and must never break a write.
      }
    }
    const message = frame(event);
    for (const client of this.clients.values()) {
      try {
        client.res.write(message);
      } catch {
        // Broken pipes are cleaned up by the close/error handlers.
      }
    }
    return event;
  }

  close(): void {
    this.closed = true;
    clearInterval(this.heartbeat);
    for (const client of this.clients.values()) {
      try {
        client.res.end();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
  }
}
