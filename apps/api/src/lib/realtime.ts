import os from 'os';
import { query } from './db.js';
import { io } from './socket.js';

let lastEmittedActivityId: number | null = null;
let prevCpuInfo = os.cpus();

function measureCpuUsagePercent(): number {
  const current = os.cpus();
  let idleDiff = 0;
  let totalDiff = 0;

  for (let i = 0; i < current.length; i++) {
    const prev = prevCpuInfo[i];
    const curr = current[i];
    if (!prev || !curr) continue;
    const prevTotal = prev.times.user + prev.times.nice + prev.times.sys + prev.times.idle + prev.times.irq;
    const currTotal = curr.times.user + curr.times.nice + curr.times.sys + curr.times.idle + curr.times.irq;
    idleDiff += curr.times.idle - prev.times.idle;
    totalDiff += currTotal - prevTotal;
  }

  prevCpuInfo = current;
  if (totalDiff <= 0) return 1;
  return Math.max(1, Math.min(99, Math.round(((totalDiff - idleDiff) / totalDiff) * 100)));
}

export const fetchRealStats = async () => {
  try {
    const countResult = await query(`SELECT 
      (SELECT COUNT(*) FROM users) AS user_count,
      (SELECT COUNT(*) FROM ai_tools WHERE is_archived = false) AS tool_count,
      (SELECT COUNT(*) FROM categories) AS sector_count,
      (SELECT COUNT(*) FROM ai_sessions WHERE status = 'active') AS session_count,
      (SELECT COUNT(*) FROM security_logs WHERE severity IN ('High', 'Critical')) AS alert_count`);

    const row = countResult.rows[0];
    const userCount = parseInt(row.user_count, 10) || 0;
    const toolCount = parseInt(row.tool_count, 10) || 0;
    const sectorCount = parseInt(row.sector_count, 10) || 0;
    const sessionCount = parseInt(row.session_count, 10) || 0;
    const alertCount = parseInt(row.alert_count, 10) || 0;

    const totalItems = userCount + toolCount;
    const userPercent = totalItems > 0 ? Math.round((userCount / totalItems) * 100) : 50;

    const freeMem = os.freemem();
    const totalMem = os.totalmem();
    const memLoad = Math.round((1 - freeMem / totalMem) * 100);
    const cpuLoad = measureCpuUsagePercent();
    const clientsCount = io ? io.engine.clientsCount : 0;

    return {
      totalUsers: userCount.toLocaleString(),
      aiTools: toolCount.toString(),
      sectors: sectorCount.toString(),
      aiSessions: sessionCount.toString(),
      securityAlerts: alertCount.toString(),
      distributions: [
        { label: 'Users', value: `${userPercent}%`, type: 'user' },
        { label: 'Tools', value: `${100 - userPercent}%`, type: 'tool' },
      ],
      nodes: [
        { label: 'API CPU Load', value: cpuLoad },
        { label: 'Host RAM Load', value: memLoad },
        { label: 'Active Sockets', value: Math.min(clientsCount * 10, 100) },
      ],
      timestamp: new Date().toISOString(),
    };
  } catch (err: any) {
    if (err?.code !== 'ENOTFOUND' && err?.code !== 'ETIMEDOUT' && err?.code !== 'ECONNREFUSED') {
      console.error('Fetch Real Stats Error:', err);
    }
    return null;
  }
};

export const fetchActivities = async () => {
  try {
    const res = await query('SELECT id, title, type, created_at FROM activity_logs ORDER BY created_at DESC LIMIT 8');
    return res.rows.map((row) => ({
      id: row.id,
      title: row.title,
      time: new Date(row.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      type: row.type,
    }));
  } catch {
    return [];
  }
};

export const fetchUsers = async () => {
  try {
    const res = await query(
      'SELECT id, username AS name, role, must_change_password AS pending, created_at FROM users ORDER BY created_at DESC LIMIT 10'
    );
    return res.rows.map((row) => ({
      id: row.id,
      name: row.name,
      role: row.role,
      status: row.pending ? 'Pending' : 'Active',
      lastLogin: new Date(row.created_at).toLocaleDateString(),
    }));
  } catch {
    return [];
  }
};

export const fetchAdmins = async () => {
  try {
    const res = await query(
      "SELECT id, username AS name, role, must_change_password AS pending, created_at FROM users WHERE LOWER(role) = 'owner' ORDER BY created_at DESC"
    );
    return res.rows.map((row) => ({
      id: row.id,
      name: row.name,
      role: row.role,
      status: row.pending ? 'Pending' : 'Active',
      permissions: 'All Access',
      joined: new Date(row.created_at).toLocaleDateString(),
    }));
  } catch {
    return [];
  }
};

export const fetchAnalyticsStats = async () => {
  try {
    const countResult = await query(`SELECT 
      (SELECT COUNT(*) FROM activity_logs) AS activity_logs_count,
      (SELECT COUNT(*) FROM audit_logs) AS audit_logs_count,
      (SELECT COUNT(*) FROM security_logs) AS security_logs_count,
      (SELECT COUNT(*) FROM ai_tools WHERE is_archived = false) AS ai_tools_count,
      (SELECT COUNT(*) FROM user_tools WHERE is_archived = false) AS user_tools_count,
      (SELECT COUNT(*) FROM ai_sessions) AS ai_sessions_count`);

    const row = countResult.rows[0];
    const totalActivity = parseInt(row.activity_logs_count, 10) || 0;
    const totalAudits = parseInt(row.audit_logs_count, 10) || 0;
    const totalSecurity = parseInt(row.security_logs_count, 10) || 0;
    const totalAiTools = parseInt(row.ai_tools_count, 10) || 0;
    const totalUserTools = parseInt(row.user_tools_count, 10) || 0;
    const totalSessions = parseInt(row.ai_sessions_count, 10) || 0;
    const totalTools = totalAiTools + totalUserTools;

    const activeSessionsCount = io ? io.engine.clientsCount : 0;
    const queueHealth = [
      { name: 'ActiveSocketClients', active: activeSessionsCount, waiting: totalSecurity, completed: totalActivity, failed: 0 },
      { name: 'ToolCatalogIndex', active: totalUserTools, waiting: 0, completed: totalAiTools, failed: 0 },
      { name: 'SessionRegistry', active: totalSessions, waiting: 0, completed: totalAudits, failed: 0 },
    ];

    let searchTrends: { tag: string; value: number }[] = [];
    try {
      const catQuery = await query(`
        SELECT category_name AS name, COUNT(*) AS count 
        FROM (
          SELECT category_name FROM ai_tools WHERE is_archived = false
          UNION ALL
          SELECT category_name FROM user_tools WHERE is_archived = false
        ) t
        WHERE category_name IS NOT NULL AND category_name != ''
        GROUP BY category_name
        ORDER BY count DESC, name ASC
        LIMIT 4
      `);

      if (catQuery.rows.length > 0) {
        const maxCount = Math.max(...catQuery.rows.map((r) => parseInt(r.count, 10)));
        searchTrends = catQuery.rows.map((r) => {
          const count = parseInt(r.count, 10);
          const percentage = maxCount > 0 ? Math.max(5, Math.min(100, Math.round((count / maxCount) * 100))) : 0;
          return {
            tag: String(r.name)
              .split(' ')
              .map((w: string) => w.charAt(0).toUpperCase() + w.slice(1))
              .join(' '),
            value: percentage,
          };
        });
      }
    } catch (catErr) {
      console.error('Error fetching category distribution:', catErr);
    }

    return {
      pageViews: totalActivity.toLocaleString(),
      apiCalls: totalAudits.toLocaleString(),
      avgSession: totalSecurity.toLocaleString(),
      tokenUsage: totalTools.toLocaleString(),
      queueHealth,
      searchTrends,
      trends: {
        pageViews: `${totalActivity}`,
        apiCalls: `${totalAudits}`,
        session: `${totalSecurity}`,
        tokens: `${totalTools}`,
      },
    };
  } catch (err: any) {
    if (err?.code !== 'ENOTFOUND' && err?.code !== 'ETIMEDOUT' && err?.code !== 'ECONNREFUSED') {
      console.error('Fetch Realtime Analytics Stats Error:', err);
    }
    return null;
  }
};

export const fetchSystemTelemetry = async () => {
  try {
    const freeMem = os.freemem();
    const totalMem = os.totalmem();
    const ramLoad = Math.round((1 - freeMem / totalMem) * 100);
    const cpuLoad = measureCpuUsagePercent();

    const start = Date.now();
    let dbStatus = 'Operational';
    let dbLatency = 1;
    try {
      await query('SELECT 1');
      dbLatency = Date.now() - start;
    } catch {
      dbStatus = 'Degraded';
    }

    const clientsCount = io ? io.engine.clientsCount : 0;
    const socketLoad = clientsCount > 0 ? Math.min(clientsCount * 10, 100) : 1;

    const uptimeSecs = Math.floor(process.uptime());
    const days = Math.floor(uptimeSecs / 86400);
    const hours = Math.floor((uptimeSecs % 86400) / 3600);
    const uptimeStr = `${days}d ${hours}h`;

    return {
      nodes: [
        { name: 'API Application Gateway', status: 'Operational', load: cpuLoad, uptime: uptimeStr, type: 'api' },
        { name: 'PostgreSQL Core Database', status: dbStatus, load: ramLoad, uptime: uptimeStr, type: 'db' },
        { name: 'WebSocket Event Broker', status: 'Operational', load: socketLoad, uptime: uptimeStr, type: 'ws' },
        { name: 'Static Client Router', status: 'Operational', load: Math.max(1, Math.round(cpuLoad * 0.8)), uptime: uptimeStr, type: 'cdn' },
      ],
      latency: [
        { region: 'Database Loop', ping: Math.max(1, dbLatency) },
        { region: 'Process Thread', ping: Math.max(1, Date.now() - start) },
        { region: 'Pipeline Gateway', ping: Math.max(1, Math.round(dbLatency * 0.6)) },
      ],
      timestamp: new Date().toISOString(),
    };
  } catch {
    return null;
  }
};

export const triggerRealTimeUpdate = async () => {
  if (!io) return;
  try {
    // Skip expensive queries if no sockets are connected
    if (io.engine.clientsCount === 0) return;

    const [stats, analytics, activities, telemetry] = await Promise.all([
      fetchRealStats(),
      fetchAnalyticsStats(),
      fetchActivities(),
      fetchSystemTelemetry(),
    ]);

    if (stats) io.to('authenticated').emit('stats_update', stats);
    if (analytics) io.to('role:owner').emit('analytics_update', analytics);
    if (activities.length > 0 && activities[0].id !== lastEmittedActivityId) {
      lastEmittedActivityId = activities[0].id;
      io.to('authenticated').emit('activity_update', activities[0]);
    }
    if (telemetry) io.to('role:owner').emit('system_telemetry', telemetry);
  } catch (err) {
    console.error('Real-time Update Error:', err);
  }
};
