import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { Server as SocketIOServer } from 'socket.io';
import * as dotenv from 'dotenv';
import { createExpressApp } from './src/server/app.ts';
import { authenticateTokenOrCookies } from './src/server/auth.ts';
import { getReplayEvents, registerSocketServer } from './src/server/audit.ts';

dotenv.config();

function parseCookieHeader(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

async function startServer() {
  const app = createExpressApp();
  const server = http.createServer(app);

  const io = new SocketIOServer(server, {
    path: '/socket.io',
    cors: {
      origin: true,
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const authToken = typeof socket.handshake.auth?.['token'] === 'string' ? socket.handshake.auth['token'] : undefined;
      const cookies = parseCookieHeader(socket.handshake.headers.cookie);
      const user = await authenticateTokenOrCookies(authToken, cookies['peak_access']);
      if (!user) {
        next(new Error('Unauthorized'));
        return;
      }
      socket.data.user = user;
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  io.on('connection', async (socket) => {
    const user = socket.data.user as {
      id: number;
      fullName: string;
      roleKey: string;
      department: string;
      modules: string[];
    };

    socket.emit('connected', { userId: user.id, roleKey: user.roleKey, serverTime: new Date().toISOString() });

    socket.on('events:replay', async (sinceId: unknown) => {
      const idNum = Number(sinceId);
      if (!Number.isFinite(idNum) || idNum < 0) return;
      const missed = await getReplayEvents(idNum, user);
      socket.emit('events:replayed', missed);
    });
  });

  registerSocketServer(io);

  if (process.env['NODE_ENV'] !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { maxAge: '7d', index: false }));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env['PORT'] || 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`PEAK FACTORY OS server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
