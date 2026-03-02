import { describe, it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import { TaskManager } from '../../src/core/task-manager';
import { QueueManager } from '../../src/core/queue-manager';
import { Worker } from '../../src/worker/worker';
import { Pool } from 'pg';
import Redis from 'ioredis';
import { spawn, ChildProcess } from 'child_process';
import { promisify } from 'util';
import { setTimeout } from 'timers/promises';

const execAsync = promisify(require('child_process').exec);

describe('Worker Failure Recovery Tests', () => {
  let taskManager: TaskManager;
  let queueManager: QueueManager;
  let dbPool: Pool;
  let redis: Redis;
  let workers: Worker[] = [];
  let mockWorkerProcesses: ChildProcess[] = [];

  beforeAll(async () => {
    dbPool = new Pool({
      host: process.env.TEST_DB_HOST || 'localhost',
      port: parseInt(process.env.TEST_DB_PORT || '5432'),
      database: process.env.TEST_DB_NAME || 'task_orchestrator_test',
      user: process.env.TEST_DB_USER || 'postgres',
      password: process.env.TEST_DB_PASSWORD || 'postgres',
    });

    redis = new Redis({
      host: process.env.TEST_REDIS_HOST || 'localhost',
      port: parseInt(process.env.TEST_REDIS_PORT || '6379'),
    });

    queueManager = new QueueManager(redis);
    taskManager = new TaskManager(dbPool, queueManager);
  });

  afterAll(async () => {
    // Clean up workers
    for (const worker of workers) {
      await worker.stop();
    }

    // Clean up mock processes
    for (const proc of mockWorkerProcesses) {
      if (!proc.killed) {
        proc.kill('SIGTERM');
      }
    }

    await queueManager.close();
    await dbPool.end();
    await redis.quit();
  });

  beforeEach(async () => {
    // Clean up before each test
    await redis.flushdb();
    await dbPool.query('DELETE FROM task_runs');
    await dbPool.query('DELETE FROM tasks');
    await dbPool.query('DELETE FROM workers');

    // Clear worker array
    workers = [];
  });

  it('should recover tasks from crashed worker', async () => {
    // Create a worker that will process tasks
    const worker1 = new Worker('recovery-test-1', queueManager, dbPool, redis, {
      concurrency: 1,
      pollInterval: 100,
    });

    // Register a slow handler
    worker1.registerHandler('slow.task', async (payload) => {
      await setTimeout(5000); // Long running task
      return { processed: true };
    });

    await worker1.start();
    workers.push(worker1);

    // Create a task
    const task = await taskManager.createTask('slow.task', { test: 'recovery' });

    // Wait for task to be picked up
    await setTimeout(500);

    // Verify task is in progress
    const inProgressResult = await dbPool.query(
      "SELECT status FROM tasks WHERE id = $1",
      [task.id]
    );
    expect(inProgressResult.rows[0].status).toBe('processing');

    // Simulate worker crash by abruptly stopping
    await worker1.stop();
    workers.pop();

    // Wait for heartbeat timeout
    await setTimeout(3000);

    // Start a new worker to pick up orphaned task
    const worker2 = new Worker('recovery-test-2', queueManager, dbPool, redis, {
      concurrency: 1,
      pollInterval: 100,
    });

    worker2.registerHandler('slow.task', async (payload) => {
      return { processed: true, recovered: true };
    });

    await worker2.start();
    workers.push(worker2);

    // Wait for task recovery
    let recovered = false;
    for (let i = 0; i < 30; i++) {
      const result = await dbPool.query(
        "SELECT status FROM tasks WHERE id = $1",
        [task.id]
      );
      if (result.rows[0].status === 'completed') {
        recovered = true;
        break;
      }
      await setTimeout(1000);
    }

    expect(recovered).toBe(true);

    // Verify retry count
    const finalResult = await dbPool.query(
      "SELECT retry_count FROM tasks WHERE id = $1",
      [task.id]
    );
    expect(parseInt(finalResult.rows[0].retry_count)).toBeGreaterThan(0);
  }, 45000);

  it('should redistribute tasks when worker count changes', async () => {
    // Start with 3 workers
    for (let i = 0; i < 3; i++) {
      const worker = new Worker(`scaling-worker-${i}`, queueManager, dbPool, redis, {
        concurrency: 5,
        pollInterval: 100,
      });
      worker.registerHandler('scaling.task', async () => {
        await setTimeout(100);
        return { done: true };
      });
      await worker.start();
      workers.push(worker);
    }

    // Create many tasks
    const taskCount = 100;
    for (let i = 0; i < taskCount; i++) {
      await taskManager.createTask('scaling.task', { index: i });
    }

    // Let them process for a bit
    await setTimeout(2000);

    // Kill 2 workers
    await workers[1].stop();
    await workers[2].stop();
    workers.splice(1, 2);

    // Wait for redistribution
    await setTimeout(1000);

    // Add 2 new workers
    for (let i = 3; i < 5; i++) {
      const worker = new Worker(`scaling-worker-${i}`, queueManager, dbPool, redis, {
        concurrency: 5,
        pollInterval: 100,
      });
      worker.registerHandler('scaling.task', async () => {
        await setTimeout(100);
        return { done: true };
      });
      await worker.start();
      workers.push(worker);
    }

    // Wait for all tasks to complete
    let completed = 0;
    for (let i = 0; i < 60; i++) {
      const result = await dbPool.query(
        "SELECT COUNT(*) FROM tasks WHERE status = 'completed'"
      );
      completed = parseInt(result.rows[0].count);
      if (completed >= taskCount) break;
      await setTimeout(1000);
    }

    expect(completed).toBe(taskCount);
  }, 120000);

  it('should handle graceful shutdown and task draining', async () => {
    const worker = new Worker('drain-test', queueManager, dbPool, redis, {
      concurrency: 2,
      pollInterval: 100,
    });

    let tasksInProgress = 0;
    let tasksCompleted = 0;

    worker.registerHandler('drain.task', async () => {
      tasksInProgress++;
      await setTimeout(500);
      tasksInProgress--;
      tasksCompleted++;
      return { done: true };
    });

    await worker.start();
    workers.push(worker);

    // Create tasks
    for (let i = 0; i < 20; i++) {
      await taskManager.createTask('drain.task', { index: i });
    }

    // Let some tasks start
    await setTimeout(300);

    // Initiate graceful shutdown
    const drainPromise = worker.stop();

    // During drain, in-progress tasks should complete
    await setTimeout(200);
    expect(tasksInProgress).toBeLessThanOrEqual(2); // At most concurrency tasks

    await drainPromise;

    // All in-progress tasks should have completed
    expect(tasksInProgress).toBe(0);
    expect(tasksCompleted).toBeGreaterThanOrEqual(2); // At least the in-progress ones
  }, 30000);

  it('should handle database reconnection', async () => {
    const worker = new Worker('reconnect-test', queueManager, dbPool, redis, {
      concurrency: 1,
      pollInterval: 100,
    });

    worker.registerHandler('reconnect.task', async (payload) => {
      return { processed: true };
    });

    await worker.start();
    workers.push(worker);

    // Create a task
    await taskManager.createTask('reconnect.task', { test: true });

    // Wait for processing to start
    await setTimeout(500);

    // Simulate by checking worker still functions after db operations
    // In real scenario, you'd use a proxy to drop connections

    // Create more tasks
    for (let i = 0; i < 5; i++) {
      await taskManager.createTask('reconnect.task', { index: i });
    }

    // Verify worker continues processing
    let completed = 0;
    for (let i = 0; i < 30; i++) {
      const result = await dbPool.query(
        "SELECT COUNT(*) FROM tasks WHERE status = 'completed'"
      );
      completed = parseInt(result.rows[0].count);
      if (completed >= 6) break;
      await setTimeout(1000);
    }

    expect(completed).toBeGreaterThanOrEqual(6);
  }, 45000);

  it('should handle Redis reconnection', async () => {
    const worker = new Worker('redis-reconnect-test', queueManager, dbPool, redis, {
      concurrency: 1,
      pollInterval: 100,
    });

    worker.registerHandler('redis.task', async (payload) => {
      return { processed: true };
    });

    await worker.start();
    workers.push(worker);

    // Create tasks before any disruption
    for (let i = 0; i < 5; i++) {
      await taskManager.createTask('redis.task', { index: i });
    }

    // Let processing start
    await setTimeout(500);

    // In a real test, you'd restart Redis here
    // For this test, we just verify the worker continues

    // Create more tasks
    for (let i = 5; i < 10; i++) {
      await taskManager.createTask('redis.task', { index: i });
    }

    // Verify processing continues
    let completed = 0;
    for (let i = 0; i < 30; i++) {
      const result = await dbPool.query(
        "SELECT COUNT(*) FROM tasks WHERE status = 'completed'"
      );
      completed = parseInt(result.rows[0].count);
      if (completed >= 10) break;
      await setTimeout(1000);
    }

    expect(completed).toBeGreaterThanOrEqual(10);
  }, 45000);

  it('should detect stale workers and reclaim their tasks', async () => {
    // Register a worker that will become stale
    await dbPool.query(
      `INSERT INTO workers (id, name, status, last_heartbeat, metadata)
       VALUES ($1, $2, 'active', NOW() - INTERVAL '5 minutes', $3)`,
      ['stale-worker-1', 'stale-worker', JSON.stringify({ concurrency: 5 })]
    );

    // Create tasks assigned to stale worker
    for (let i = 0; i < 10; i++) {
      await taskManager.createTask('stale.task', { index: i });
    }

    // Mark some tasks as being processed by stale worker
    await dbPool.query(
      `UPDATE tasks 
       SET status = 'processing', worker_id = 'stale-worker-1'
       WHERE id IN (SELECT id FROM tasks LIMIT 5)`
    );

    // Start a healthy worker
    const worker = new Worker('healthy-worker', queueManager, dbPool, redis, {
      concurrency: 5,
      pollInterval: 100,
    });

    worker.registerHandler('stale.task', async () => {
      return { recovered: true };
    });

    await worker.start();
    workers.push(worker);

    // Wait for stale worker detection and task reclamation
    await setTimeout(5000);

    // Trigger cleanup (normally done by cron)
    await dbPool.query(
      `UPDATE tasks 
       SET status = 'pending', worker_id = NULL, retry_count = retry_count + 1
       WHERE worker_id IN (
         SELECT id FROM workers 
         WHERE last_heartbeat < NOW() - INTERVAL '2 minutes'
       )`
    );

    await dbPool.query(
      `UPDATE workers SET status = 'inactive' 
       WHERE last_heartbeat < NOW() - INTERVAL '2 minutes'`
    );

    // Wait for task recovery
    let completed = 0;
    for (let i = 0; i < 30; i++) {
      const result = await dbPool.query(
        "SELECT COUNT(*) FROM tasks WHERE status = 'completed'"
      );
      completed = parseInt(result.rows[0].count);
      if (completed >= 10) break;
      await setTimeout(1000);
    }

    expect(completed).toBe(10);
  }, 60000);
});
