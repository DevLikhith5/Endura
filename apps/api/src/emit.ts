import type { Env } from './env';
import type { LiveEvent } from '@endura/shared';

/**
 * Best-effort live broadcast. Never throws into the workflow — a lost
 * websocket frame must not fail a durable step. No-ops when the LIVE
 * binding is absent (e.g. local dev without a DO migration applied).
 */
export async function emitLive(env: Env, event: LiveEvent): Promise<void> {
  try {
    if (!env.LIVE) return;
    const id = env.LIVE.idFromName(event.runId);
    const stub = env.LIVE.get(id);
    await stub.publish(event);
  } catch {
    // swallow: observability is not a correctness dependency
  }
}
