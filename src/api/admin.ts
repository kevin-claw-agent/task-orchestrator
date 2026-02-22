import { Router } from 'express';
import { pg, taskQueue } from '../task-api';
import { DeadLetterQueue } from '../queue';

const router = Router();
const dlq = new DeadLetterQueue();

// Worker drain - gracefully stop accepting new tasks
router.post('/workers/:id/drain', async (req, res) => {
  try {
    const workerId = req.params.id;
    
    // Update worker status to draining
    const result = await pg.query(
      `UPDATE workers SET status = 'draining', updated_at = NOW() 
       WHERE id = $1 RETURNING *`,
      [workerId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Worker not found' });
    }

    console.log(`[Admin] Worker ${workerId} set to draining mode`);
    
    res.json({
      message: 'Worker set to draining mode',
      worker: result.rows[0]
    });
  } catch (error) {
    console.error('Error draining worker:', error);
    res.status(500).json({ error: 'Failed to drain worker' });
  }
});

// Graceful shutdown - drain all workers
router.post('/workers/shutdown', async (req, res) => {
  try {
    const { timeoutSeconds = 60 } = req.body;
    
    // Set all active workers to draining
    await pg.query(
      `UPDATE workers SET status = 'draining', updated_at = NOW() 
       WHERE status = 'active'`
    );

    console.log(`[Admin] All workers set to draining mode (timeout: ${timeoutSeconds}s)`);

    // Wait for running tasks to complete
    let waited = 0;
    const checkInterval = setInterval(async () => {
      const result = await pg.query(
        "SELECT COUNT(*) FROM tasks WHERE status = 'running'"
      );
      const runningCount = parseInt(result.rows[0].count);
      
      if (runningCount === 0 || waited >= timeoutSeconds) {
        clearInterval(checkInterval);
        if (runningCount > 0) {
          console.log(`[Admin] Shutdown timeout reached with ${runningCount} tasks still running`);
        } else {
          console.log('[Admin] All tasks completed, shutdown complete');
        }
      }
      waited += 5;
    }, 5000);

    res.json({
      message: 'Graceful shutdown initiated',
      timeoutSeconds,
      status: 'draining'
    });
  } catch (error) {
    console.error('Error during shutdown:', error);
    res.status(500).json({ error: 'Failed to initiate shutdown' });
  }
});

// Get global statistics
router.get('/stats', async (req, res) => {
  try {
    const [
      tasksResult,
      runsResult,
      workersResult,
      queueResult,
      throughputResult,
      latencyResult
    ] = await Promise.all([
      // Task counts by status
      pg.query(`
        SELECT status, COUNT(*) as count 
        FROM tasks 
        GROUP BY status
      `),
      
      // Task runs statistics
      pg.query(`
        SELECT 
          COUNT(*) as total_runs,
          AVG(duration_ms) as avg_duration,
          COUNT(*) FILTER (WHERE status = 'completed') as completed_runs,
          COUNT(*) FILTER (WHERE status = 'failed') as failed_runs
        FROM task_runs
        WHERE started_at > NOW() - INTERVAL '1 hour'
      `),
      
      // Worker statistics
      pg.query(`
        SELECT 
          COUNT(*) FILTER (WHERE status = 'active' AND last_heartbeat > NOW() - INTERVAL '2 minutes') as active,
          COUNT(*) FILTER (WHERE status = 'draining') as draining,
          COUNT(*) FILTER (WHERE last_heartbeat <= NOW() - INTERVAL '2 minutes') as stale
        FROM workers
      `),
      
      // Queue statistics
      pg.query(`
        SELECT 
          type,
          COUNT(*) FILTER (WHERE status = 'pending') as pending,
          COUNT(*) FILTER (WHERE status = 'running') as running,
          COUNT(*) FILTER (WHERE status = 'completed') as completed,
          COUNT(*) FILTER (WHERE status = 'failed') as failed
        FROM tasks
        GROUP BY type
      `),
      
      // Throughput (tasks per minute)
      pg.query(`
        SELECT 
          COUNT(*) FILTER (WHERE status = 'completed' AND updated_at > NOW() - INTERVAL '1 minute') as per_minute,
          COUNT(*) FILTER (WHERE status = 'completed' AND updated_at > NOW() - INTERVAL '5 minutes') / 5.0 as per_5min,
          COUNT(*) FILTER (WHERE status = 'completed' AND updated_at > NOW() - INTERVAL '1 hour') / 60.0 as per_hour
        FROM tasks
      `),
      
      // Latency percentiles
      pg.query(`
        SELECT 
          percentile_cont(0.50) WITHIN GROUP (ORDER BY duration_ms) as p50,
          percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) as p95,
          percentile_cont(0.99) WITHIN GROUP (ORDER BY duration_ms) as p99
        FROM task_runs
        WHERE status = 'completed' AND started_at > NOW() - INTERVAL '1 hour'
      `)
    ]);

    const taskCounts = tasksResult.rows.reduce((acc: any, row: any) => {
      acc[row.status] = parseInt(row.count);
      return acc;
    }, {});

    res.json({
      tasks: {
        byStatus: taskCounts,
        total: Object.values(taskCounts).reduce((a: any, b: any) => a + b, 0)
      },
      runs: {
        totalLastHour: parseInt(runsResult.rows[0].total_runs) || 0,
        avgDurationMs: Math.round(runsResult.rows[0].avg_duration) || 0,
        completed: parseInt(runsResult.rows[0].completed_runs) || 0,
        failed: parseInt(runsResult.rows[0].failed_runs) || 0,
        successRate: runsResult.rows[0].total_runs > 0 
          ? (parseInt(runsResult.rows[0].completed_runs) / parseInt(runsResult.rows[0].total_runs))
          : 0
      },
      workers: {
        active: parseInt(workersResult.rows[0].active) || 0,
        draining: parseInt(workersResult.rows[0].draining) || 0,
        stale: parseInt(workersResult.rows[0].stale) || 0
      },
      queues: queueResult.rows.map((row: any) => ({
        type: row.type,
        pending: parseInt(row.pending),
        running: parseInt(row.running),
        completed: parseInt(row.completed),
        failed: parseInt(row.failed)
      })),
      throughput: {
        perMinute: parseInt(throughputResult.rows[0].per_minute) || 0,
        per5Minutes: parseFloat(throughputResult.rows[0].per_5min) || 0,
        perHour: parseFloat(throughputResult.rows[0].per_hour) || 0
      },
      latency: {
        p50: Math.round(latencyResult.rows[0].p50) || 0,
        p95: Math.round(latencyResult.rows[0].p95) || 0,
        p99: Math.round(latencyResult.rows[0].p99) || 0
      }
    });
  } catch (error) {
    console.error('Error getting stats:', error);
    res.status(500).json({ error: 'Failed to get stats' });
  }
});

// Pause a queue (stop processing new tasks)
router.post('/queues/pause', async (req, res) => {
  try {
    const { queueName = 'tasks', reason } = req.body;
    
    // Mark queue as paused in Redis
    await (await import('../task-api')).redis.set(`queue:${queueName}:paused`, 'true', 'EX', 3600);
    
    console.log(`[Admin] Queue ${queueName} paused: ${reason || 'No reason provided'}`);
    
    res.json({
      message: `Queue ${queueName} paused`,
      queueName,
      reason
    });
  } catch (error) {
    console.error('Error pausing queue:', error);
    res.status(500).json({ error: 'Failed to pause queue' });
  }
});

// Resume a paused queue
router.post('/queues/resume', async (req, res) => {
  try {
    const { queueName = 'tasks' } = req.body;
    
    await (await import('../task-api')).redis.del(`queue:${queueName}:paused`);
    
    console.log(`[Admin] Queue ${queueName} resumed`);
    
    res.json({
      message: `Queue ${queueName} resumed`,
      queueName
    });
  } catch (error) {
    console.error('Error resuming queue:', error);
    res.status(500).json({ error: 'Failed to resume queue' });
  }
});

// Check if queue is paused
router.get('/queues/:name/status', async (req, res) => {
  try {
    const queueName = req.params.name;
    const isPaused = await (await import('../task-api')).redis.get(`queue:${queueName}:paused`);
    
    res.json({
      queueName,
      paused: isPaused === 'true',
      status: isPaused === 'true' ? 'paused' : 'active'
    });
  } catch (error) {
    console.error('Error checking queue status:', error);
    res.status(500).json({ error: 'Failed to check queue status' });
  }
});

// Clean up failed tasks
router.delete('/tasks/failed', async (req, res) => {
  try {
    const { olderThanHours = 24, batchSize = 1000 } = req.query;
    
    const cutoff = new Date(Date.now() - parseInt(olderThanHours as string) * 60 * 60 * 1000);
    
    // Get failed tasks to clean up
    const tasksResult = await pg.query(
      `SELECT id FROM tasks 
       WHERE status = 'failed' AND updated_at < $1
       LIMIT $2`,
      [cutoff, parseInt(batchSize as string)]
    );
    
    const taskIds = tasksResult.rows.map(r => r.id);
    
    if (taskIds.length === 0) {
      return res.json({ cleaned: 0, message: 'No failed tasks to clean up' });
    }
    
    // Remove from BullMQ
    for (const taskId of taskIds) {
      const job = await taskQueue.getJob(taskId);
      if (job) {
        await job.remove();
      }
    }
    
    // Delete from database
    await pg.query(
      `DELETE FROM tasks WHERE id = ANY($1)`,
      [taskIds]
    );
    
    console.log(`[Admin] Cleaned up ${taskIds.length} failed tasks`);
    
    res.json({
      cleaned: taskIds.length,
      olderThan: cutoff.toISOString()
    });
  } catch (error) {
    console.error('Error cleaning failed tasks:', error);
    res.status(500).json({ error: 'Failed to clean failed tasks' });
  }
});

// Clean up completed tasks (archive or delete)
router.delete('/tasks/completed', async (req, res) => {
  try {
    const { olderThanHours = 168, archive = false } = req.query; // Default 7 days
    
    const cutoff = new Date(Date.now() - parseInt(olderThanHours as string) * 60 * 60 * 1000);
    
    if (archive === 'true') {
      // Archive to separate table before deleting
      await pg.query(`
        INSERT INTO task_archives (id, type, payload, status, created_at, completed_at)
        SELECT id, type, payload, status, created_at, updated_at
        FROM tasks
        WHERE status = 'completed' AND updated_at < $1
      `, [cutoff]);
    }
    
    const result = await pg.query(
      `DELETE FROM tasks WHERE status = 'completed' AND updated_at < $1`,
      [cutoff]
    );
    
    console.log(`[Admin] Cleaned up ${result.rowCount} completed tasks`);
    
    res.json({
      cleaned: result.rowCount,
      archived: archive === 'true',
      olderThan: cutoff.toISOString()
    });
  } catch (error) {
    console.error('Error cleaning completed tasks:', error);
    res.status(500).json({ error: 'Failed to clean completed tasks' });
  }
});

// Get Dead Letter Queue items
router.get('/dlq', async (req, res) => {
  try {
    const { limit = '100' } = req.query;
    const items = await dlq.getAll(parseInt(limit as string));
    const stats = await dlq.getStats();
    
    res.json({
      items,
      stats
    });
  } catch (error) {
    console.error('Error getting DLQ:', error);
    res.status(500).json({ error: 'Failed to get DLQ' });
  }
});

// Retry a task from DLQ
router.post('/dlq/:taskId/retry', async (req, res) => {
  try {
    const taskId = req.params.taskId;
    await dlq.retry(taskId);
    
    res.json({
      message: `Task ${taskId} retried from DLQ`,
      taskId
    });
  } catch (error) {
    console.error('Error retrying DLQ task:', error);
    res.status(500).json({ error: 'Failed to retry task' });
  }
});

// Purge old DLQ items
router.delete('/dlq', async (req, res) => {
  try {
    const { olderThanHours = '24' } = req.query;
    const purged = await dlq.purge(parseInt(olderThanHours as string));
    
    res.json({
      purged,
      olderThanHours: parseInt(olderThanHours as string)
    });
  } catch (error) {
    console.error('Error purging DLQ:', error);
    res.status(500).json({ error: 'Failed to purge DLQ' });
  }
});

// Trigger a cron job manually
router.post('/cron/:name/trigger', async (req, res) => {
  try {
    const cronName = req.params.name;
    
    const result = await pg.query(
      'SELECT * FROM cron_jobs WHERE name = $1',
      [cronName]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Cron job not found' });
    }
    
    const cronJob = result.rows[0];
    
    // Create a task immediately
    const { v4: uuidv4 } = await import('uuid');
    const taskId = uuidv4();
    
    await pg.query(
      `INSERT INTO tasks (id, type, payload, status, priority, max_retries, created_at, scheduled_at)
       VALUES ($1, $2, $3, 'pending', $4, $5, NOW(), NOW())`,
      [
        taskId,
        cronJob.task_type,
        JSON.stringify(cronJob.payload),
        cronJob.priority,
        cronJob.max_retries
      ]
    );
    
    await taskQueue.add(cronJob.task_type, {
      taskId,
      type: cronJob.task_type,
      payload: cronJob.payload
    }, {
      jobId: taskId,
      priority: cronJob.priority
    });
    
    res.json({
      message: `Cron job ${cronName} triggered`,
      taskId
    });
  } catch (error) {
    console.error('Error triggering cron job:', error);
    res.status(500).json({ error: 'Failed to trigger cron job' });
  }
});

// Health check with detailed status
router.get('/health', async (req, res) => {
  try {
    const checks = await Promise.all([
      // Database check
      pg.query('SELECT 1').then(() => ({ name: 'database', status: 'healthy' })).catch(() => ({ name: 'database', status: 'unhealthy' })),
      
      // Redis check
      (await import('../task-api')).redis.ping().then(() => ({ name: 'redis', status: 'healthy' })).catch(() => ({ name: 'redis', status: 'unhealthy' })),
      
      // Workers check
      pg.query("SELECT COUNT(*) FROM workers WHERE status = 'active' AND last_heartbeat > NOW() - INTERVAL '2 minutes'")
        .then(r => ({ name: 'workers', status: parseInt(r.rows[0].count) > 0 ? 'healthy' : 'warning', count: parseInt(r.rows[0].count) }))
        .catch(() => ({ name: 'workers', status: 'unhealthy' }))
    ]);
    
    const allHealthy = checks.every(c => c.status === 'healthy');
    const statusCode = allHealthy ? 200 : checks.some(c =㸾 c.status === 'unhealthy') ? 503 : 200;
    
    res.status(statusCode).json({
      status: allHealthy ? 'healthy' : 'degraded',
      checks
    });
  } catch (error) {
    res.status(503).json({
      status: 'unhealthy',
      error: 'Health check failed'
    });
  }
});

export default router;
