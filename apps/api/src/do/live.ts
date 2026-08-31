import { DurableObject } from 'cloudflare:workers';
import { LIVE_EVENT_TAG_PREFIX, type LiveEvent } from '@endura/shared';
import type { Env } from '../env';

/**
 * Hibernation-backed WebSocket broadcast hub for a single run.
 *
 * Responsibilities: accept dashboard connections, tag them by run id, and
 * fan out `publish()` payloads to every connected client. It holds no
 * durable state — D1 is the source of truth; this DO is pure transport.
 * While no messages flow it hibernates (free-tier, ~zero cost).
 */
export class LiveRunDO extends DurableObject {
  private readonly runId: string;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.runId = ctx.id.toString();
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected websocket upgrade', { status: 426 });
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server, [`${LIVE_EVENT_TAG_PREFIX}${this.runId}`]);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    // Dashboard sends keep-alive "ping" JSON. Echo back a pong so the client
    // can distinguish a live-but-idle socket from a dead one.
    if (typeof message === 'string') {
      try {
        const parsed = JSON.parse(message) as { type?: string };
        if (parsed.type === 'ping') {
          ws.send(JSON.stringify({ kind: 'pong', runId: this.runId }));
        }
      } catch {
        // ignore malformed control frames
      }
    }
  }

  async webSocketClose(
    _ws: WebSocket,
    _code: number,
    _reason: string,
    _wasClean: boolean
  ): Promise<void> {
    // The socket is already closing here; there is nothing to send back.
  }

  async publish(event: LiveEvent): Promise<void> {
    const sockets = this.ctx.getWebSockets(`${LIVE_EVENT_TAG_PREFIX}${this.runId}`);
    if (sockets.length === 0) return;
    const data = JSON.stringify(event);
    for (const socket of sockets) {
      try {
        socket.send(data);
      } catch {
        // a client that vanished between getWebSockets() and send()
      }
    }
  }
}
