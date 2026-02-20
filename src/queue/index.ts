import { Queue, Job, Worker } from 'bullmq';
import { pg, redis } from '../task-api';
import { v4 as uuidv4 } from 'uuid';
import cron from 'node-cron';

// Priority queue with custom scoring
interface PriorityJob {
  id: string;
  priority: number;
  scheduledAt: Date;
  data: any;
}

// Delayed job scheduler
export class DelayedJobScheduler {
  private queue: Queue;
  private checkInterval: NodeJS.Timeout | null = null;

  constructor(queueName: string = 'tasks') {
    this.queue = new Queue(queueName, { connection: redis });
  }

  async scheduleDelayedJob(
    taskType: string,
    payload: any,
    delayMs: number,
    options: {
      priority?: number;
      maxRetries?: number;
      idempotencyKey?: string;
    } = {}
  ): Promise<string> {
    const taskId = uuidv4();
    const scheduledAt = new Date(Date.now() + delayMs);

    // Store in database
    await pg.query(
      `INSERT INTO tasks (id, type, payload, status, priority, max_retries, 
       idempotency_key, created_at, scheduled_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), $8)`,
      [
        taskId,
        taskType,
        JSON.stringify(payload),
        'pending',
        options.priority || 5,
        options.maxRetries || 3,
        options.idempotencyKey || null,
        scheduledAt
      ]
    );

    // Add to BullMQ with delay
    await this.queue.add(taskType, {
      taskId,
      type: taskType,
      payload
    }, {
      jobId: taskId,
      priority: options.priority || 5,
      delay: delayMs
    });

    console.log(`[DelayedJob] Task ${taskId} scheduled for ${scheduledAt.toISOString()}`);
    return taskId;
  }

  async scheduleAt(
    taskType: string,
    payload: any,
    date: Date,
    options?: {
      priority?: number;
      maxRetries?: number;
      idempotencyKey?: string;
    }
  ): Promise<string> {
    const delayMs = date.getTime() - Date.now();
    if (delayMs < 0) {
      throw new Error('Cannot schedule task in the past');
    }
    return this.scheduleDelayedJob(taskType, payload, delayMs, options);
  }

  async getDelayedJobs(): Promise<Job[]> {
    return this.queue.getDelayed();
  }

  async removeDelayedJob(jobId: string): Promise<void> {
    const job = await this.queue.getJob(jobId);
    if (job) {
      await job.remove();
      await pg.query(
        "UPDATE tasks SET status = 'cancelled', updated_at = NOW() WHERE id = $1",
        [jobId]
      );
    }
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}

// Cron job scheduler
export class CronJobScheduler {
  private cronTasks: Map<string, cron.ScheduledTask> = new Map();
  private queue: Queue;

  constructor(queueName: string = 'tasks') {
    this.queue = new Queue(queueName, { connection: redis });
  }

  // Register a cron job
  async registerCronJob(
    name: string,
    cronExpression: string,
    taskType: string,
    payload: any,
    options: {
      priority?: number;
      maxRetries?: number;
      timezone?: string;
    } = {}
  ): Promise<void> {
    // Validate cron expression
    if (!cron.validate(cronExpression)) {
      throw new Error(`Invalid cron expression: ${cronExpression}`);
    }

    // Store cron job configuration
    await pg.query(
      `INSERT INTO cron_jobs (name, cron_expression, task_type, payload, priority, max_retries, timezone, enabled)
       VALUES ($1, $2, $3, $4, $5, $6, $7, true)
       ON CONFLICT (name) DO UPDATE SET
       cron_expression = $2, task_type = $3, payload = $4, priority = $5, max_retries = $6, timezone = $7`,
      [
        name,
        cronExpression,
        taskType,
        JSON.stringify(payload),
        options.priority || 5,
        options.maxRetries || 3,
        options.timezone || 'UTC'
      ]
    );

    // Schedule the cron task
    const scheduledTask = cron.schedule(
      cronExpression,
      async () => {
        console.log(`[CronJob] Executing scheduled task: ${name}`);
        await this.createCronTask(name, taskType, payload, options);
      },
      {
        scheduled: true,
        timezone: options.timezone
      }
    );

    this.cronTasks.set(name, scheduledTask);
    console.log(`[CronJob] Registered: ${name} (${cronExpression})`);
  }

  private async createCronTask(
    cronName: string,
    taskType: string,
    payload: any,
    options: any
  ): Promise<void> {
    const taskId = uuidv4();
    const idempotencyKey = `cron:${cronName}:${Date.now()}`;

    await pg.query(
      `INSERT INTO tasks (id, type, payload, status, priority, max_retries, 
       idempotency_key, created_at, scheduled_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())`,
      [
        taskId,
        taskType,
        JSON.stringify(payload),
        'pending',
        options.priority || 5,
        options.maxRetries || 3,
        idempotencyKey
      ]
    );

    await this.queue.add(taskType, {
      taskId,
      type: taskType,
      payload,
      cronJob: cronName
    }, {
      jobId: taskId,
      priority: options.priority || 5
    });
  }

  async stopCronJob(name: string): Promise<void> {
    const task = this.cronTasks.get(name);
    if (task) {
      task.stop();
      this.cronTasks.delete(name);
    }
    await pg.query(
      "UPDATE cron_jobs SET enabled = false WHERE name = $1",
      [name]
    );
  }

  async startCronJob(name: string): Promise<void> {
    const task = this.cronTasks.get(name);
    if (task) {
      task.start();
    }
    await pg.query(
      "UPDATE cron_jobs SET enabled = true WHERE name = $1",
      [name]
    );
  }

  async deleteCronJob(name: string): Promise<void> {
    await this.stopCronJob(name);
    await pg.query(
      "DELETE FROM cron_jobs WHERE name = $1",
      [name]
    );
  }

  async listCronJobs(): Promise<any[]> {
    const result = await pg.query(
      `SELECT name, cron_expression, task_type, priority, enabled, 
       last_run, next_run, created_at
       FROM cron_jobs ORDER BY name`
    );
    return result.rows;
  }

  async loadActiveCronJobs(): Promise<void> {
    const result = await pg.query(
      "SELECT * FROM cron_jobs WHERE enabled = true"
    );

    for (const job of result.rows) {
      await this.registerCronJob(
        job.name,
        job.cron_expression,
        job.task_type,
        job.payload,
        {
          priority: job.priority,
          maxRetries: job.max_retries,
          timezone: job.timezone
        }
      );
    }
    console.log(`[CronJob] Loaded ${result.rows.length} active cron jobs`);
  }

  async close(): Promise<void> {
    for (const [name, task] of this.cronTasks) {
      task.stop();
    }
    this.cronTasks.clear();
    await this.queue.close();
  }
}

// Priority queue implementation with custom ordering
export class PriorityQueue {
  private redis: typeof redis;
  private queueKey: string;

  constructor(queueName: string = 'priority-tasks') {
    this.redis = redis;
    this.queueKey = `queue:${queueName}`;
  }

  // Add task with priority (lower number = higher priority)
  async add(job: PriorityJob): Promise<void> {
    // Score: priority * 1000000000000 + timestamp (for FIFO within same priority)
    const score = job.priority * 1000000000000 + job.scheduledAt.getTime();
    await this.redis.zadd(this.queueKey, score, JSON.stringify(job));
  }

  // Get next job (highest priority, FIFO within same priority)
  async getNext(): Promise<PriorityJob | null> {
    const result = await this.redis.zpopmin(this.queueKey);
    if (result.length === 0) return null;
    return JSON.parse(result[0]);
  }

  // Peek at next job without removing
  async peek(): Promise<PriorityJob | null> {
    const result = await this.redis.zrange(this.queueKey, 0, 0);
    if (result.length === 0) return null;
    return JSON.parse(result[0]);
  }

  // Get queue length
  async length(): Promise<number> {
    return this.redis.zcard(this.queueKey);
  }

  // Get jobs by priority range
  async getByPriorityRange(minPriority: number, maxPriority: number): Promise<PriorityJob[]> {
    const minScore = minPriority * 1000000000000;
    const maxScore = (maxPriority + 1) * 1000000000000 - 1;
    const results = await this.redis.zrangebyscore(this.queueKey, minScore, maxScore);
    return results.map(r => JSON.parse(r));
  }
}

// Dead Letter Queue (DLQ)
export class DeadLetterQueue {
  private redis: typeof redis;
  private dlqKey: string = 'queue:dlq';
  private maxRetries: number = 3;

  constructor(maxRetries: number = 3) {
    this.redis = redis;
    this.maxRetries = maxRetries;
  }

  async add(
    taskId: string,
    taskType: string,
    payload: any,
    error: string,
    attemptCount: number
  ): Promise<void> {
    const deadLetter = {
      taskId,
      type: taskType,
      payload,
      error,
      attemptCount,
      diedAt: new Date().toISOString()
    };

    await this.redis.lpush(this.dlqKey, JSON.stringify(deadLetter));
    
    // Update task status
    await pg.query(
      `UPDATE tasks SET status = 'dead_letter', updated_at = NOW() 
       WHERE id = $1`,
      [taskId]
    );

    console.log(`[DLQ] Task ${taskId} moved to dead letter queue after ${attemptCount} attempts`);
  }

  async getAll(limit: number = 100): Promise<any[]> {
    const results = await this.redis.lrange(this.dlqKey, 0, limit - 1);
    return results.map(r => JSON.parse(r));
  }

  async retry(taskId: string): Promise<void> {
    const items = await this.getAll(1000);
    const item = items.find(i => i.taskId === taskId);
    
    if (!item) {
      throw new Error(`Task ${taskId} not found in DLQ`);
    }

    // Remove from DLQ
    await this.redis.lrem(this.dlqKey, 0, JSON.stringify(item));

    // Re-queue the task
    const { pg: pgClient, taskQueue } = await import('../task-api');
    
    await pgClient.query(
      `UPDATE tasks SET status = 'pending', updated_at = NOW() 
       WHERE id = $1`,
      [taskId]
    );

    await taskQueue.add(item.type, {
      taskId,
      type: item.type,
      payload: item.payload
    }, {
      jobId: taskId
    });

    console.log(`[DLQ] Task ${taskId} retried from dead letter queue`);
  }

  async purge(olderThanHours: number = 24): Promise<number> {
    const items = await this.getAll(10000);
    const cutoff = Date.now() - (olderThanHours * 60 * 60 * 1000);
    let purged = 0;

    for (const item of items) {
      const diedAt = new Date(item.diedAt).getTime();
      if (diedAt < cutoff) {
        await this.redis.lrem(this.dlqKey, 0, JSON.stringify(item));
        purged++;
      }
    }

    console.log(`[DLQ] Purged ${purged} old items`);
    return purged;
  }

  async getStats(): Promise<{ total: number; byType: Record<string, number> }> {
    const items = await this.getAll(10000);
    const byType: Record<string, number> = {};
    
    for (const item of items) {
      byType[item.type] = (byType[item.type] || 0) + 1;
    }

    return {
      total: items.length,
      byType
    };
  }
}

// Rate limiter for queue processing
export class RateLimiter {
  private redis: typeof redis;
  private prefix: string = 'ratelimit:';

  constructor() {
    this.redis = redis;
  }

  async checkLimit(
    key: string,
    maxRequests: number,
    windowSeconds: number
  ): Promise<{ allowed: boolean; remaining: number; resetTime: number }> {
    const now = Math.floor(Date.now() / 1000);
    const windowKey = `${this.prefix}${key}:${Math.floor(now / windowSeconds)}`;
    
    const current = await this.redis.incr(windowKey);
    if (current === 1) {
      await this.redis.expire(windowKey, windowSeconds);
    }

    const allowed = current <= maxRequests;
    const remaining = Math.max(0, maxRequests - current);
    const resetTime = (Math.floor(now / windowSeconds) + 1) * windowSeconds;

    return { allowed, remaining, resetTime };
  }
}
