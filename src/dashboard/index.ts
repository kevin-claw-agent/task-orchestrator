import express from 'express';
import path from 'path';
import { pg } from '../task-api';
import { EventEmitter } from 'events';

const app = express();
const dashboardEvents = new EventEmitter();

// Serve static files
app.use(express.static(path.join(__dirname, 'public')));

// API routes
app.get('/api/stats', async (req, res) => {
  try {
    const stats = await getDashboardStats();
    res.json(stats);
  } catch (error) {
    console.error('Error fetching stats:', error);
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
});

app.get('/api/workers', async (req, res) => {
  try {
    const workers = await getWorkers();
    res.json({ workers });
  } catch (error) {
    console.error('Error fetching workers:', error);
    res.status(500).json({ error: 'Failed to fetch workers' });
  }
});

app.get('/api/tasks', async (req, res) => {
  try {
    const { status, type, limit = '50' } = req.query;
    
    let query = 'SELECT * FROM tasks WHERE 1=1';
    const params: any[] = [];
    let paramIdx = 1;
    
    if (status) {
      query += ` AND status = $${paramIdx++}`;
      params.push(status);
    }
    if (type) {
      query += ` AND type = $${paramIdx++}`;
      params.push(type);
    }
    
    query += ` ORDER BY created_at DESC LIMIT $${paramIdx++}`;
    params.push(parseInt(limit as string));
    
    const result = await pg.query(query, params);
    res.json({ tasks: result.rows });
  } catch (error) {
    console.error('Error fetching tasks:', error);
    res.status(500).json({ error: 'Failed to fetch tasks' });
  }
});

// SSE endpoint for real-time updates
app.get('/api/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  
  // Send initial data
  sendUpdate(res, 'stats', getDashboardStats());
  sendUpdate(res, 'workers', getWorkers());
  sendUpdate(res, 'tasks', getRecentTasks());

  // Subscribe to updates
  const onStats = (data: any) => sendUpdate(res, 'stats', data);
  const onWorkers = (data: any) => sendUpdate(res, 'workers', data);
  const onTasks = (data: any) => sendUpdate(res, 'tasks', data);

  dashboardEvents.on('stats', onStats);
  dashboardEvents.on('workers', onWorkers);
  dashboardEvents.on('tasks', onTasks);

  // Heartbeat to keep connection alive
  const heartbeat = setInterval(() => {
    res.write(':heartbeat\n\n');
  }, 30000);

  // Cleanup on disconnect
  req.on('close', () => {
    clearInterval(heartbeat);
    dashboardEvents.off('stats', onStats);
    dashboardEvents.off('workers', onWorkers);
    dashboardEvents.off('tasks', onTasks);
  });
});

function sendUpdate(res: express.Response, type: string, dataPromise: Promise<any> | any) {
  Promise.resolve(dataPromise).then(data => {
    res.write(`data: ${JSON.stringify({ type, payload: data })}\n\n`);
  }).catch(err => {
    console.error(`Error sending ${type} update:`, err);
  });
}

// Get dashboard statistics
async function getDashboardStats() {
  const [
    pendingResult,
    runningResult,
    completedResult,
    failedResult,
    workersResult,
    recentCompletedResult,
    recentFailedResult
  ] = await Promise.all([
    pg.query("SELECT COUNT(*) FROM tasks WHERE status = 'pending'"),
    pg.query("SELECT COUNT(*) FROM tasks WHERE status = 'running'"),
    pg.query("SELECT COUNT(*) FROM tasks WHERE status = 'completed'"),
    pg.query("SELECT COUNT(*) FROM tasks WHERE status = 'failed'"),
    pg.query("SELECT COUNT(*) FROM workers WHERE status = 'active' AND last_heartbeat > NOW() - INTERVAL '2 minutes'"),
    pg.query("SELECT COUNT(*) FROM tasks WHERE status = 'completed' AND updated_at > NOW() - INTERVAL '1 minute'"),
    pg.query("SELECT COUNT(*) FROM tasks WHERE status = 'failed' AND updated_at > NOW() - INTERVAL '1 minute'")
  ]);

  const pending = parseInt(pendingResult.rows[0].count);
  const running = parseInt(runningResult.rows[0].count);
  const completed = parseInt(completedResult.rows[0].count);
  const failed = parseInt(failedResult.rows[0].count);
  const totalProcessed = completed + failed;

  return {
    pending,
    running,
    completed,
    failed,
    activeWorkers: parseInt(workersResult.rows[0].count),
    totalProcessed,
    completedLastMinute: parseInt(recentCompletedResult.rows[0].count),
    failedLastMinute: parseInt(recentFailedResult.rows[0].count)
  };
}

// Get worker nodes
async function getWorkers() {
  const result = await pg.query(
    `SELECT * FROM workers 
     WHERE last_heartbeat > NOW() - INTERVAL '5 minutes'
     ORDER BY last_heartbeat DESC`
  );
  return result.rows;
}

// Get recent tasks
async function getRecentTasks() {
  const result = await pg.query(
    `SELECT * FROM tasks 
     ORDER BY created_at DESC 
     LIMIT 50`
  );
  return result.rows;
}

// Broadcast updates periodically
setInterval(async () => {
  const stats = await getDashboardStats();
  dashboardEvents.emit('stats', stats);
}, 2000);

setInterval(async () => {
  const workers = await getWorkers();
  dashboardEvents.emit('workers', workers);
}, 5000);

setInterval(async () => {
  const tasks = await getRecentTasks();
  dashboardEvents.emit('tasks', tasks);
}, 3000);

const PORT = process.env.DASHBOARD_PORT || 3003;

export function startDashboard() {
  app.listen(PORT, () => {
    console.log(`[Dashboard] Server running on port ${PORT}`);
    console.log(`[Dashboard] Open http://localhost:${PORT} to view`);
  });
}

export default app;
