import express from 'express';
import { pg, redis } from '../task-api';

const router = express.Router();

// Health check endpoint
router.get('/health', async (req, res) => {
  try {
    // Check database
    await pg.query('SELECT 1');
    
    // Check Redis
    await redis.ping();
    
    res.json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      services: {
        database: 'connected',
        redis: 'connected'
      }
    });
  } catch (error) {
    res.status(503).json({
      status: 'unhealthy',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// Worker heartbeat endpoint (used by Python workers)
router.post('/workers/heartbeat', async (req, res) => {
  try {
    const { worker_id, types, hostname, pid, status } = req.body;
    
    await pg.query(
      `INSERT INTO workers (id, hostname, pid, types, status, last_heartbeat, started_at)
       VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
       ON CONFLICT (id) DO UPDATE SET 
       hostname = $2, pid = $3, types = $4, status = $5, last_heartbeat = NOW()`,
      [worker_id, hostname, pid, types, status]
    );
    
    res.json({ received: true });
  } catch (error) {
    console.error('Heartbeat error:', error);
    res.status(500).json({ error: 'Failed to record heartbeat' });
  }
});

// Task completion endpoint (used by Python workers)
router.post('/tasks/:id/complete', async (req, res) => {
  try {
    const taskId = req.params.id;
    const { success, output, error, duration_ms, worker_id } = req.body;
    
    const status = success ? 'completed' : 'failed';
    
    // Update task
    await pg.query(
      `UPDATE tasks SET status = $1, updated_at = NOW() WHERE id = $2`,
      [status, taskId]
    );
    
    // Update task run
    await pg.query(
      `UPDATE task_runs 
       SET status = $1, output = $2, error = $3, duration_ms = $4, completed_at = NOW()
       WHERE task_id = $5 AND worker_id = $6 AND status = 'running'`,
      [status, JSON.stringify(output), error ? JSON.stringify({ message: error }) : null, duration_ms, taskId, worker_id]
    );
    
    res.json({ success: true });
  } catch (err) {
    console.error('Complete task error:', err);
    res.status(500).json({ error: 'Failed to complete task' });
  }
});

export default router;
