import { Worker, Job } from 'bullmq';
import { pg, redis } from '../task-api';
import { config } from '../config';

// Worker registry
const WORKER_ID = `${config.workerName}-${process.pid}`;

interface TaskData {
  taskId: string;
  type: string;
  payload: any;
}

// Task handler registry
const handlers: Map<string, Function> = new Map();

// Register task handler
export function registerHandler(taskType: string, handler: Function) {
  handlers.set(taskType, handler);
  console.log(`[Worker] Registered handler for: ${taskType}`);
}

// Default handlers
registerHandler('echo', async (payload: any) => {
  return { echoed: payload, timestamp: new Date().toISOString() };
});

registerHandler('delay', async (payload: { seconds: number }) => {
  await new Promise(resolve => setTimeout(resolve, payload.seconds * 1000));
  return { delayed: payload.seconds };
});

// Create worker
export const taskWorker = new Worker('tasks', async (job: Job) => {
  const { taskId, type, payload } = job.data as TaskData;
  const attempt = job.attemptsMade + 1;
  
  console.log(`[Worker] Processing task ${taskId} (attempt ${attempt})`);

  // Update task status
  await pg.query(
    "UPDATE tasks SET status = 'running', updated_at = NOW() WHERE id = $1",
    [taskId]
  );

  // Create run record
  const runRes = await pg.query(
    `INSERT INTO task_runs (task_id, attempt, worker_id, status, input, started_at)
     VALUES ($1, $2, $3, $4, $5, NOW()) RETURNING id`,
    [taskId, attempt, WORKER_ID, 'running', JSON.stringify(payload)]
  );
  const runId = runRes.rows[0].id;

  const startTime = Date.now();
  
  try {
    // Get handler
    const handler = handlers.get(type);
    if (!handler) {
      throw new Error(`No handler registered for task type: ${type}`);
    }

    // Execute with timeout
    const timeoutMs = (await pg.query(
      'SELECT timeout_seconds FROM tasks WHERE id = $1',
      [taskId]
    )).rows[0]?.timeout_seconds * 1000 || 300000;

    const result = await Promise.race([
      handler(payload),
      new Promise((_, reject) => 
        setTimeout(() => reject(new Error('Task timeout')), timeoutMs)
      )
    ]);

    const duration = Date.now() - startTime;

    // Update run record
    await pg.query(
      `UPDATE task_runs SET status = 'completed', output = $1, duration_ms = $2, completed_at = NOW()
       WHERE id = $3`,
      [JSON.stringify(result), duration, runId]
    );

    // Update task status
    await pg.query(
      "UPDATE tasks SET status = 'completed', updated_at = NOW() WHERE id = $1",
      [taskId]
    );

    console.log(`[Worker] Task ${taskId} completed in ${duration}ms`);
    return result;

  } catch (error) {
    const duration = Date.now() - startTime;
    const errorData = {
      message: error instanceof Error ? error.message : 'Unknown error',
      stack: error instanceof Error ? error.stack : undefined
    };

    // Update run record
    await pg.query(
      `UPDATE task_runs SET status = 'failed', error = $1, duration_ms = $2, completed_at = NOW()
       WHERE id = $3`,
      [JSON.stringify(errorData), duration, runId]
    );

    // Check if should retry
    const taskRes = await pg.query(
      'SELECT max_retries FROM tasks WHERE id = $1',
      [taskId]
    );
    const maxRetries = taskRes.rows[0]?.max_retries || 3;

    if (attempt >= maxRetries) {
      await pg.query(
        "UPDATE tasks SET status = 'failed', updated_at = NOW() WHERE id = $1",
        [taskId]
      );
      console.log(`[Worker] Task ${taskId} failed permanently`);
    } else {
      console.log(`[Worker] Task ${taskId} failed, will retry`);
    }

    throw error;
  }
}, { 
  connection: redis, 
  concurrency: config.concurrency || 5,
  limiter: {
    max: 100,
    duration: 1000
  }
});

// Worker event handlers
taskWorker.on('completed', (job) => {
  console.log(`[Worker] Job ${job.id} completed`);
});

taskWorker.on('failed', (job, err) => {
  console.error(`[Worker] Job ${job?.id} failed:`, err.message);
});

// Heartbeat
async function sendHeartbeat() {
  await pg.query(
    `INSERT INTO workers (id, hostname, pid, types, status, last_heartbeat, started_at)
     VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
     ON CONFLICT (id) DO UPDATE SET 
     status = $5, last_heartbeat = NOW()`,
    [WORKER_ID, require('os').hostname(), process.pid, Array.from(handlers.keys()), 'active']
  );
}

// Send heartbeat every 30s
setInterval(sendHeartbeat, 30000);
sendHeartbeat();

console.log(`[Worker] Started: ${WORKER_ID}`);
console.log(`[Worker] Concurrency: ${config.concurrency || 5}`);
