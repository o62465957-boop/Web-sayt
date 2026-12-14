import { io, type Socket } from 'socket.io-client';
import type { QueryClient } from '@tanstack/react-query';
import { getAccessToken } from './api.ts';
import { useUiStore } from '../store/uiStore.ts';

let socket: Socket | null = null;

function playSoftPing() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.08);
    gain.gain.setValueAtTime(0.04, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
  } catch {
    // ignore audio restrictions
  }
}

export function connectRealtimeSocket(
  queryClient: QueryClient,
  soundEnabled: boolean,
  pushEnabled: boolean,
): () => void {
  if (socket) {
    socket.disconnect();
    socket = null;
  }

  const store = useUiStore.getState();
  store.setConnectionState(navigator.onLine ? 'reconnecting' : 'offline');

  socket = io({
    path: '/socket.io',
    withCredentials: true,
    auth: { token: getAccessToken() || undefined },
    transports: ['websocket', 'polling'],
  });

  const handleDomainEvent = (ev: {
    eventId: number;
    eventType: string;
    module: string;
    payload: Record<string, unknown>;
    actorName: string;
    createdAt: string;
  }) => {
    const s = useUiStore.getState();
    s.setLastEventId(ev.eventId);
    s.triggerHighlight(ev.module);

    const mod = ev.module;
    if (mod === 'finance') queryClient.invalidateQueries({ queryKey: ['finance'] });
    else if (mod === 'growth') queryClient.invalidateQueries({ queryKey: ['kpi'] });
    else if (mod === 'factory') {
      queryClient.invalidateQueries({ queryKey: ['factory'] });
      queryClient.invalidateQueries({ queryKey: ['quality'] });
    } else if (mod === 'quality') {
      queryClient.invalidateQueries({ queryKey: ['quality'] });
      queryClient.invalidateQueries({ queryKey: ['factory'] });
    } else if (mod === 'books') queryClient.invalidateQueries({ queryKey: ['books'] });
    else if (mod === 'hr') queryClient.invalidateQueries({ queryKey: ['hr'] });
    else if (mod === 'letters') queryClient.invalidateQueries({ queryKey: ['letters'] });
    else if (mod === 'tasks') queryClient.invalidateQueries({ queryKey: ['tasks'] });
    else if (mod === 'ideas') queryClient.invalidateQueries({ queryKey: ['ideas'] });
    else if (mod === 'admin') {
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      queryClient.invalidateQueries({ queryKey: ['admin-invites'] });
      queryClient.invalidateQueries({ queryKey: ['admin-roles'] });
    } else if (mod === 'notifications') {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      if (soundEnabled) playSoftPing();
      if (pushEnabled && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const nObj = ev.payload['notification'] as { titleEn?: string; titleUz?: string } | undefined;
        const msg = s.lang === 'uz' ? nObj?.titleUz : nObj?.titleEn;
        if (msg) {
          new Notification('PEAK FACTORY OS', { body: msg, icon: '/pwa-192x192.png' });
        }
      }
    }
  };

  socket.on('connect', () => {
    const s = useUiStore.getState();
    s.setConnectionState('live');
    if (s.lastEventId > 0) {
      socket?.emit('events:replay', s.lastEventId);
    }
  });

  socket.on('disconnect', () => {
    useUiStore.getState().setConnectionState(navigator.onLine ? 'reconnecting' : 'offline');
  });

  socket.on('connect_error', () => {
    useUiStore.getState().setConnectionState(navigator.onLine ? 'reconnecting' : 'offline');
  });

  socket.on('domain:event', handleDomainEvent);

  socket.on('events:replayed', (events: Parameters<typeof handleDomainEvent>[0][]) => {
    for (const ev of events) {
      handleDomainEvent(ev);
    }
  });

  return () => {
    socket?.disconnect();
    socket = null;
  };
}
