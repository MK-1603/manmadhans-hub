import './config/env.js';
import { createServer } from 'http';
import os from 'os';
import cluster from 'cluster';
import { setupMaster, setupWorker } from '@socket.io/sticky';
import { createAdapter, setupPrimary } from '@socket.io/cluster-adapter';

import app from './app.js';
import pool, { query } from './lib/db.js';
import { PORT, VERSION, ENV, IS_PRODUCTION, getCorsOrigins, getApiUrl } from './config/env.js';
import { initSocket } from './lib/socket.js';
import {
  fetchRealStats,
  fetchActivities,
  triggerRealTimeUpdate,
  fetchSystemTelemetry,
  fetchAnalyticsStats,
} from './lib/realtime.js';
import { ensureSystemTables } from './lib/logger.js';
import { verifyJwtToken, AuthenticatedUser } from './middleware/auth.js';
import { sendPushToAll } from './routes/push.js';

const logger = {
  info: (msg: string) => console.log(`[i] ${msg}`),
  success: (msg: string) => console.log(`[OK] ${msg}`),
  warn: (msg: string) => console.warn(`[!] ${msg}`),
  error: (msg: string) => console.error(`[x] ${msg}`),
};

if (cluster.isPrimary) {
  const cpus = os.cpus();
  const maxWorkers = Number(process.env.CLUSTER_WORKERS) || (IS_PRODUCTION ? Math.min(cpus.length, 4) : 1);
  const apiEndpoint = getApiUrl() ? `${getApiUrl()}/api/${VERSION}` : `http://localhost:${PORT}/api/${VERSION}`;

  logger.info(`Starting ManMadhan's Hub API (${ENV}) | Workers: ${maxWorkers} | Endpoint: ${apiEndpoint}`);

  const httpServer = createServer();
  setupMaster(httpServer, { loadBalancingMethod: 'round-robin' });
  setupPrimary();

  httpServer.listen(PORT, '0.0.0.0', () => {
    logger.success(`API Gateway Master [${process.pid}] listening on port ${PORT}`);
  });

  for (let i = 0; i < maxWorkers; i++) {
    cluster.fork();
  }

  cluster.on('exit', (worker) => {
    logger.warn(`Worker ${worker.process.pid} exited. Restarting...`);
    cluster.fork();
  });

  const shutdown = () => {
    logger.warn('Master shutdown initiated...');
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
} else {
  interface ActiveSession {
    id: string;
    userId: number;
    node: string;
    browser: string;
    ip: string;
    location: string;
    user: string;
    role: 'owner' | 'member';
    active: boolean;
  }

  const activeSessions = new Map<string, ActiveSession>();
  const httpServer = createServer(app);
  const allowedOrigins = getCorsOrigins();

  const io = initSocket(httpServer, allowedOrigins);
  io.adapter(createAdapter());
  setupWorker(io);

  // Enforce JWT authentication on every Socket.IO connection
  io.use(async (socket, next) => {
    try {
      const authToken =
        (socket.handshake.auth?.token as string | undefined) ||
        (typeof socket.handshake.headers.authorization === 'string' &&
        socket.handshake.headers.authorization.startsWith('Bearer ')
          ? socket.handshake.headers.authorization.slice(7).trim()
          : undefined);

      if (!authToken) {
        return next(new Error('Authentication required'));
      }

      const user = await verifyJwtToken(authToken);
      if (!user) {
        return next(new Error('Invalid or expired session'));
      }

      socket.data.user = user;
      next();
    } catch {
      next(new Error('Authentication failed'));
    }
  });

  const broadcastSessionsUpdate = (userId: number) => {
    const userSessions = Array.from(activeSessions.values()).filter((s) => s.userId === userId);
    io.to(`user:${userId}`).emit('sessions_update', userSessions);
  };

  const broadcastAllSessionsUpdate = () => {
    io.to('role:owner').emit('all_sessions_update', Array.from(activeSessions.values()));
  };

  io.on('add_session_sync', (session: ActiveSession) => {
    activeSessions.set(session.id, session);
    broadcastSessionsUpdate(session.userId);
    broadcastAllSessionsUpdate();
  });

  io.on('remove_session_sync', (data: { id: string; userId: number }) => {
    activeSessions.delete(data.id);
    broadcastSessionsUpdate(data.userId);
    broadcastAllSessionsUpdate();
  });

  io.on('force_logout_sync', (data: { targetSocketId: string }) => {
    const targetSocket = io.sockets.sockets.get(data.targetSocketId);
    if (targetSocket) {
      targetSocket.emit('force_logout');
      targetSocket.disconnect(true);
    }
  });

  io.on('connection', async (socket) => {
    const authUser = socket.data.user as AuthenticatedUser;
    socket.join('authenticated');
    socket.join(`user:${authUser.id}`);
    socket.join(`role:${authUser.role}`);

    // Emit initial scoped updates
    const stats = await fetchRealStats();
    if (stats) socket.emit('stats_update', stats);

    if (authUser.role === 'owner') {
      const [activities, telemetry, analytics] = await Promise.all([
        fetchActivities(),
        fetchSystemTelemetry(),
        fetchAnalyticsStats(),
      ]);
      activities.forEach((activity) => socket.emit('activity_update', activity));
      if (telemetry) socket.emit('system_telemetry', telemetry);
      if (analytics) socket.emit('analytics_update', analytics);
    }

    socket.on('request_stats', async () => {
      const freshStats = await fetchRealStats();
      if (freshStats) socket.emit('stats_update', freshStats);
    });

    socket.on('request_all_sessions', () => {
      if (authUser.role !== 'owner') return;
      socket.emit('all_sessions_update', Array.from(activeSessions.values()));
    });

    socket.on('request_my_sessions', () => {
      const userSessions = Array.from(activeSessions.values()).filter((s) => s.userId === authUser.id);
      socket.emit('sessions_update', userSessions);
    });

    socket.on('request_activities', async () => {
      const freshActivities = await fetchActivities();
      freshActivities.forEach((activity) => socket.emit('activity_update', activity));
    });

    socket.on('request_telemetry', async () => {
      if (authUser.role !== 'owner') return;
      const freshTelemetry = await fetchSystemTelemetry();
      if (freshTelemetry) socket.emit('system_telemetry', freshTelemetry);
    });

    socket.on('request_analytics', async () => {
      if (authUser.role !== 'owner') return;
      const freshAnalytics = await fetchAnalyticsStats();
      if (freshAnalytics) socket.emit('analytics_update', freshAnalytics);
    });

    socket.on('register_session', (data: { browser?: string; location?: string }) => {
      const forwarded = socket.handshake.headers['x-forwarded-for'];
      const clientIp =
        (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined) ||
        socket.handshake.address ||
        'Unknown';

      const newSession: ActiveSession = {
        id: socket.id,
        userId: authUser.id,
        node: `MM-WORKER-${process.pid}`,
        browser: String(data?.browser || 'Browser').slice(0, 120),
        ip: clientIp,
        location: String(data?.location || 'Verified Session').slice(0, 120),
        user: authUser.username,
        role: authUser.role,
        active: true,
      };
      activeSessions.set(socket.id, newSession);
      io.serverSideEmit('add_session_sync', newSession);
      broadcastSessionsUpdate(authUser.id);
      broadcastAllSessionsUpdate();
    });

    socket.on('revoke_session', (targetSocketId: string) => {
      const session = activeSessions.get(targetSocketId);
      if (!session) return;
      if (authUser.role !== 'owner' && session.userId !== authUser.id) {
        return;
      }

      const targetSocket = io.sockets.sockets.get(targetSocketId);
      if (targetSocket) {
        targetSocket.emit('force_logout');
        targetSocket.disconnect(true);
      } else {
        io.serverSideEmit('force_logout_sync', { targetSocketId });
      }

      activeSessions.delete(targetSocketId);
      io.serverSideEmit('remove_session_sync', { id: targetSocketId, userId: session.userId });
      broadcastSessionsUpdate(session.userId);
      broadcastAllSessionsUpdate();
    });

    socket.on('password_changed', () => {
      const otherSessions = Array.from(activeSessions.values()).filter(
        (s) => s.userId === authUser.id && s.id !== socket.id
      );

      otherSessions.forEach((s) => {
        const ts = io.sockets.sockets.get(s.id);
        if (ts) {
          ts.emit('force_logout');
          ts.disconnect(true);
        } else {
          io.serverSideEmit('force_logout_sync', { targetSocketId: s.id });
        }
        activeSessions.delete(s.id);
        io.serverSideEmit('remove_session_sync', { id: s.id, userId: authUser.id });
      });

      broadcastSessionsUpdate(authUser.id);
    });

    // Only authenticated owners can dispatch platform-wide notifications
    socket.on('client_trigger_notification', (data: { title: string; desc?: string; type?: string; roles?: string[] }) => {
      if (authUser.role !== 'owner') return;
      if (!data?.title) return;
      io.to('authenticated').emit('notification', {
        title: String(data.title).slice(0, 120),
        desc: String(data.desc || '').slice(0, 500),
        type: String(data.type || 'info').slice(0, 32),
        roles: Array.isArray(data.roles) ? data.roles : ['owner', 'member'],
      });
      sendPushToAll(String(data.title), String(data.desc || ''), '/dashboard').catch(() => {});
    });

    socket.on('join_compare_room', (roomName: string) => {
      const targetRoom = `compare:${String(roomName || 'global_compare').slice(0, 64)}`;
      socket.join(targetRoom);
    });

    socket.on('leave_compare_room', (roomName: string) => {
      const targetRoom = `compare:${String(roomName || 'global_compare').slice(0, 64)}`;
      socket.leave(targetRoom);
    });

    socket.on('compare_slot_changed', (data: { roomName?: string; slotIndex: number; tool: any }) => {
      const targetRoom = `compare:${String(data?.roomName || 'global_compare').slice(0, 64)}`;
      socket.to(targetRoom).emit('compare_slot_changed', {
        slotIndex: data.slotIndex,
        tool: data.tool,
        sender: socket.id,
      });
    });

    socket.on('compare_verdict_triggered', (data: { roomName?: string }) => {
      const targetRoom = `compare:${String(data?.roomName || 'global_compare').slice(0, 64)}`;
      socket.to(targetRoom).emit('compare_verdict_triggered');
    });

    socket.on('compare_verdict_completed', (data: { roomName?: string; verdictData?: unknown }) => {
      if (!data?.verdictData || typeof data.verdictData !== 'object') return;
      const targetRoom = `compare:${String(data?.roomName || 'global_compare').slice(0, 64)}`;
      socket.to(targetRoom).emit('compare_verdict_completed', { verdictData: data.verdictData });
    });

    socket.on('ping_heartbeat', (ack) => {
      if (typeof ack === 'function') ack({ serverTime: Date.now() });
    });

    socket.on('disconnect', () => {
      const session = activeSessions.get(socket.id);
      if (session) {
        activeSessions.delete(socket.id);
        io.serverSideEmit('remove_session_sync', { id: socket.id, userId: session.userId });
        broadcastSessionsUpdate(session.userId);
        broadcastAllSessionsUpdate();
      }
    });
  });

  let statsTimer: NodeJS.Timeout | null = null;
  const startStatsEmitter = () => {
    const emitUpdates = async () => {
      await triggerRealTimeUpdate();
      statsTimer = setTimeout(emitUpdates, 15000);
    };
    statsTimer = setTimeout(emitUpdates, 15000);
  };

  const shutdown = async () => {
    logger.warn(`Worker ${process.pid} shutting down...`);
    if (statsTimer) clearTimeout(statsTimer);
    io.close();
    if (pool && typeof pool.end === 'function') await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  async function workerMain() {
    try {
      await query('SELECT 1');
      await ensureSystemTables();
      logger.success(`[Worker ${process.pid}] Database Link: ESTABLISHED`);
      startStatsEmitter();
    } catch (err) {
      logger.error(`[Worker ${process.pid}] System bootstrap failed.`);
      console.error(err);
      process.exit(1);
    }
  }

  workerMain();
}

export default app;
