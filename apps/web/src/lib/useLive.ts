import { useEffect, useRef, useState } from 'react';
import { liveUrl, type LiveEvent } from '../lib/api';

export type ConnectionState = 'connecting' | 'open' | 'closed';

type LiveMessage = LiveEvent | { kind: 'pong'; runId: string };

export function useLive(runId: string, onEvent: (event: LiveEvent) => void): ConnectionState {
  const [state, setState] = useState<ConnectionState>('connecting');
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    let socket: WebSocket | null = null;
    let closed = false;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;

    const connect = () => {
      if (closed) return;
      setState('connecting');
      socket = new WebSocket(liveUrl(runId));

      socket.onopen = () => {
        attempts = 0;
        setState('open');
        pingTimer = setInterval(() => {
          socket?.send(JSON.stringify({ type: 'ping' }));
        }, 20_000);
      };

      socket.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(ev.data as string) as LiveMessage;
          if (parsed.kind !== 'pong') onEventRef.current(parsed);
        } catch {
          // ignore malformed frames
        }
      };

      socket.onclose = () => {
        if (pingTimer) clearInterval(pingTimer);
        if (closed) return;
        setState('closed');
        const delay = Math.min(30_000, 1000 * 2 ** attempts);
        attempts += 1;
        reconnectTimer = setTimeout(connect, delay);
      };

      socket.onerror = () => socket?.close();
    };

    connect();

    return () => {
      closed = true;
      if (pingTimer) clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [runId]);

  return state;
}
