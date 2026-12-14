import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Server as SocketIOServer } from 'socket.io';
import { io as ioClient, type Socket } from 'socket.io-client';

vi.mock('../src/db/index.ts', () => {
  let seq = 1;
  return {
    db: {
      insert: () => ({
        values: (vals: Record<string, unknown>) => ({
          returning: async () => [{ id: seq++, ...vals, createdAt: new Date() }],
        }),
      }),
    },
  };
});

import { emitDomainEvent, registerSocketServer } from '../src/server/audit.ts';

describe('Real-Time WebSocket Sync & RBAC Isolation', () => {
  let httpServer: http.Server;
  let io: SocketIOServer;
  let port = 0;
  let opsSocket: Socket;
  let accSocket: Socket;

  beforeAll(async () => {
    httpServer = http.createServer();
    io = new SocketIOServer(httpServer, { path: '/socket.io' });
    io.use((socket, next) => {
      const role = String(socket.handshake.auth['role'] || 'emp');
      socket.data.user = {
        id: role === 'ops' ? 10 : 20,
        roleKey: role,
        department: role === 'ops' ? 'operations' : 'accounting',
        modules: role === 'ops' ? ['home', 'factory', 'quality'] : ['home', 'books', 'finance'],
      };
      next();
    });
    registerSocketServer(io);

    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => {
        const addr = httpServer.address();
        port = typeof addr === 'object' && addr ? addr.port : 0;
        resolve();
      });
    });
  });

  afterAll(async () => {
    opsSocket?.disconnect();
    accSocket?.disconnect();
    await new Promise<void>((resolve) => io.close(() => resolve()));
  });

  it('broadcasts factory updates to authorized clients while isolating unauthorized roles', async () => {
    opsSocket = ioClient(`http://127.0.0.1:${port}`, { path: '/socket.io', auth: { role: 'ops' } });
    accSocket = ioClient(`http://127.0.0.1:${port}`, { path: '/socket.io', auth: { role: 'acc' } });

    await Promise.all([
      new Promise<void>((res) => opsSocket.on('connect', () => res())),
      new Promise<void>((res) => accSocket.on('connect', () => res())),
    ]);

    const opsEvents: unknown[] = [];
    const accEvents: unknown[] = [];
    opsSocket.on('domain:event', (ev) => opsEvents.push(ev));
    accSocket.on('domain:event', (ev) => accEvents.push(ev));

    await emitDomainEvent({
      eventType: 'factory:batch_opened',
      module: 'factory',
      actorName: 'Ops Manager',
      payload: { batchCode: 'PEAK-FROST-2026-001' },
    });

    await new Promise((r) => setTimeout(r, 120));
    expect(opsEvents.length).toBe(1);
    expect(accEvents.length).toBe(0);
  });
});
