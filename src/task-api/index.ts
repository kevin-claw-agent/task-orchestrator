import { Queue, Job } from 'bullmq';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import { config } from './config';

const redis = new Redis(config.redisUrl);
const pg = new Pool({ connectionString: config.databaseUrl });

// Task queue with priorities
const taskQueue = new Queue('tasks', {
  connection: redis,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 2000 },
    removeOnComplete: 100,
    removeOnFail: 50
  }
});

interface CreateTaskRequest {
  type: string;
  payload: any;
  priority?: number;
  maxRetries?: number;
  timeoutSeconds?: number;
  idempotencyKey?: string;
  scheduledAt?: Date;
}

interface Task {
  id: string;
  type: string;
  payload: any;
  status: string;
  priority: number;
  maxRetries: number;
  timeoutSeconds: number;
  idempotencyKey?: string;
  createdAt: Date;
  scheduledAt: Date;
}

// Create new task with idempotency support
export async function createTask(request: CreateTaskRequest): Promise<Task> {
  // Check idempotency
  if (request.idempotencyKey) {
    const existingRes = await pg.query(
      'SELECT task_id FROM idempotency_keys WHERE key = $1',
      [request.idempotencyKey]
    );
    
    if (existingRes.rows.length > 0) {
      const taskRes = await pg.query(
        'SELECT * FROM tasks WHERE id = $1',
        [existingRes.rows[0].task_id]
      );
      console.log(`[TaskAPI] Returning existing task for idempotency key: ${request.idempotencyKey}`);
      return taskRes.rows[0];
    }
  }

  const taskId = uuidv4();
  const now = new Date();
  const scheduledAt = request.scheduledAt || now;

  // Insert task
  await pg.query(
    `INSERT INTO tasks (id, type, payload, status, priority, max_retries, timeout_seconds, 
     idempotency_key, created_at, scheduled_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      taskId,
      request.type,
      JSON.stringify(request.payload),
      'pending',
      request.priority || 5,
      request.maxRetries || 3,
      request.timeoutSeconds || 300,
      request.idempotencyKey || null,
      now,
      scheduledAt
    ]
  );

  // Store idempotency key if provided
  if (request.idempotencyKey) {
    const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000); // 24h expiry
    await pg.query(
      `INSERT INTO idempotency_keys (key, task_id, expires_at)
       VALUES ($1, $2, $3)`,
      [request.idempotencyKey, taskId, expiresAt]
    );
  }

  // Add to BullMQ queue
  await taskQueue.add(request.type, {
    taskId,
    type: request.type,
    payload: request.payload
  }, {
    jobId: taskId,
    priority: request.priority || 5,
    delay: scheduledAt > now ? scheduledAt.getTime() - now.getTime() : 0
  });

  console.log(`[TaskAPI] Task ${taskId} created (type: ${request.type})`);

  return {
    id: taskId,
    type: request.type,
    payload: request.payload,
    status: 'pending',
    priority: request.priority || 5,
    maxRetries: request.maxRetries || 3,
    timeoutSeconds: request.timeoutSeconds || 300,
    idempotencyKey: request.idempotencyKey,
    createdAt: now,
    scheduledAt
  };
}

// Get task status with run history
export async function getTask(taskId: string) {
  const taskRes = await pg.query(
    'SELECT * FROM tasks WHERE id = $1',
    [taskId]
  );
  
  if (taskRes.rows.length === 0) {
    return null;
  }

  const runsRes = await pg.query(
    'SELECT * FROM task_runs WHERE task_id = $1 ORDER BY attempt ASC',
    [taskId]
  );

  return {
    task: taskRes.rows[0],
    runs: runsRes.rows
  };
}

// List tasks with filtering
export async function listTasks(options: {
  status?: string;
  type?: string;
  limit?: number;
  offset?: number;
} = {}) {
  const { status, type, limit = 10, offset = 0 } = options;
  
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
  
  query += ` ORDER BY created_at DESC LIMIT $${paramIdx++} OFFSET $${paramIdx++}`;
  params.push(limit, offset);
  
  const res = await pg.query(query, params);
  return res.rows;
}

// Cancel pending task
export async function cancelTask(taskId: string): Promise<boolean> {
  const taskRes = await pg.query(
    'SELECT status FROM tasks WHERE id = $1',
    [taskId]
  );
  
  if (taskRes.rows.length === 0) {
    return false;
  }
  
  if (taskRes.rows[0].status !== 'pending') {
    return false; // Can only cancel pending tasks
  }

  await pg.query(
    "UPDATE tasks SET status = 'cancelled', updated_at = NOW() WHERE id = $1",
    [taskId]
  );

  // Remove from queue if still there
  const job = await taskQueue.getJob(taskId);
  if (job) {
    await job.remove();
  }

  console.log(`[TaskAPI] Task ${taskId} cancelled`);
  return true;
}

export { pg, redis, taskQueue };
