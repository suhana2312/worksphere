import http from 'http';
import { Server as SocketIOServer } from 'socket.io';
import { config } from '../config/env';
import { verifyAccessToken } from '../middleware/auth';
import { logger } from '../lib/logger';

let io: SocketIOServer | null = null;

export function attachSocketServer(server: http.Server): SocketIOServer {
  io = new SocketIOServer(server, {
    cors: {
      origin: config.CORS_ORIGINS.split(',').map((s) => s.trim()),
      credentials: true,
    },
  });

  io.use((socket, next) => {
    try {
      const token =
        (socket.handshake.auth?.token as string | undefined) ||
        socket.handshake.headers.authorization?.replace(/^Bearer\s+/i, '');
      if (!token) return next(new Error('Unauthorized'));
      const user = verifyAccessToken(token);
      socket.data.user = user;
      next();
    } catch {
      next(new Error('Invalid token'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user as { id: string; orgId: string };
    // Strict tenant-scoped room; clients cannot join another organization's room
    const room = `org:${user.orgId}`;
    void socket.join(room);
    logger.debug('ws_connected', { userId: user.id, orgId: user.orgId });

    socket.on('disconnect', () => {
      logger.debug('ws_disconnected', { userId: user.id, orgId: user.orgId });
    });
  });

  return io;
}

export function emitOrgEvent(orgId: string, event: string, payload: unknown) {
  if (!io) return;
  io.to(`org:${orgId}`).emit(event, payload);
}
