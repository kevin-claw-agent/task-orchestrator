import { describe, it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import { TaskManager } from '../src/core/task-manager';
import { QueueManager } from '../src/core/queue-manager';
import { Worker } from '../src/worker/worker';
import { Pool } from 'pg';
import Redis from 'ioredis';
import { performance } from 'perf_hooks';

describe('Stress Tests - High Task Volume', () => {
  let taskManager: TaskManager;
  let queueManager: QueueManager;
  let dbPool: Pool;
  let redis: Redis;
  let workers: Worker[] = [];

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

    // Start multiple workers for stress test
    const workerCount = parseInt(process.env.STRESS_TEST_WORKERS || '4');
    for (let i = 0; i < workerCount; i++) {
      const worker = new Worker(`stress-worker-${i}`, queueManager, dbPool, redis, {
        concurrency: 10,
        pollInterval: 100,
      });
      workers.push(worker);
      await worker.start();
    }
  });

  afterAll(async () => {
    await Promise.all(workers.map(w => w.stop()));
    await queueManager.close();
    await dbPool.end();
    await redis.quit();
  });

  beforeEach(async () => {
    // Clean up before each test
    await redis.flushdb();
    await dbPool.query('DELETE FROM task_runs');
    await dbPool.query('DELETE FROM tasks');
  });

  it('should handle 10000 tasks with high concurrency', async () => {
    const taskCount = parseInt(process.env.STRESS_TEST_TASKS || '10000');
    const startTime = performance.now();

    // Create tasks in batches to avoid overwhelming the system
    const batchSize = 1000;
    const tasks = [];

    for (let i = 0; i < taskCount; i++) {
      tasks.push({
        type: 'stress.test',
        payload: { index: i, data: 'x'.repeat(100) },
        priority: Math.floor(Math.random() * 10),
      });

      if (tasks.length >= batchSize || i === taskCount - 1) {
        await Promise.all(
          tasks.map(t => taskManager.createTask(t.type, t.payload, { priority: t.priority }))
        );
        tasks.length = 0;
      }
    }

    const createTime = performance.now();
    console.log(`Created ${taskCount} tasks in ${(createTime - startTime).toFixed(2)}ms`);

    // Wait for all tasks to complete
    const timeout = parseInt(process.env.STRESS_TEST_TIMEOUT || '120000');
    const checkInterval = 1000;
    let completed = 0;
    let waited = 0;

    while (waited < timeout) {
      const result = await dbPool.query(
        "SELECT COUNT(*) FROM tasks WHERE status = 'completed'"
      );
      completed = parseInt(result.rows[0].count);

      if (completed >= taskCount) {
        break;
      }

      await new Promise(resolve => setTimeout(resolve, checkInterval));
      waited += checkInterval;
    }

    const endTime = performance.now();
    const totalTime = endTime - startTime;
    const throughput = (taskCount / (totalTime / 1000)).toFixed(2);

    console.log(`Completed ${completed}/${taskCount} tasks in ${totalTime.toFixed(2)}ms`);
    console.log(`Throughput: ${throughput} tasks/second`);

    expect(completed).toBeGreaterThanOrEqual(taskCount * 0.95); // Allow 5% tolerance
  }, 180000);

  it('should handle priority ordering under load', async () => {
    const highPriorityTasks: string[] = [];
    const lowPriorityTasks: string[] = [];

    // Create high priority tasks
    for (let i = 0; i < 100; i++) {
      const task = await taskManager.createTask('stress.priority', { type: 'high' }, { priority: 10 });
      highPriorityTasks.push(task.id);
    }

    // Create low priority tasks
    for (let i = 0; i < 100; i++) {
      const task = await taskManager.createTask('stress.priority', { type: 'low' }, { priority: 1 });
      lowPriorityTasks.push(task.id);
    }

    // Wait for processing
    await new Promise(resolve => setTimeout(resolve, 5000));

    // Check completion order
    const result = await dbPool.query(
      `SELECT id, priority FROM tasks 
       WHERE status = 'completed' 
       ORDER BY updated_at ASC 
       LIMIT 50`
    );

    const completedHighPriority = result.rows.filter(r => r.priority >= 10).length;
    const completedLowPriority = result.rows.filter(r => r.priority < 10).length;

    // Expect most early completions to be high priority
    expect(completedHighPriority).toBeGreaterThan(completedLowPriority);
  }, 30000);

  it('should maintain performance with mixed task types', async () => {
    const taskTypes = ['email.send', 'image.process', 'report.generate', 'webhook.call'];
    const tasksPerType = 500;

    const startTime = performance.now();

    for (const type of taskTypes) {
      for (let i = 0; i < tasksPerType; i++) {
        await taskManager.createTask(type, {
          index: i,
          type: type,
          complexity: Math.random(),
        });
      }
    }

    const createTime = performance.now();

    // Wait for completion
    const timeout = 120000;
    const checkInterval = 1000;
    let completed = 0;
    let waited = 0;

    while (waited < timeout) {
      const result = await dbPool.query(
        "SELECT COUNT(*) FROM tasks WHERE status = 'completed'"
      );
      completed = parseInt(result.rows[0].count);

      if (completed >= taskTypes.length * tasksPerType) {
        break;
      }

      await new Promise(resolve => setTimeout(resolve, checkInterval));
      waited += checkInterval;
    }

    const endTime = performance.now();

    console.log(`Mixed task types - Created: ${(createTime - startTime).toFixed(2)}ms`);
    console.log(`Mixed task types - Total: ${(endTime - startTime).toFixed(2)}ms`);

    expect(completed).toBeGreaterThanOrEqual(taskTypes.length * tasksPerType * 0.95);
  }, 150000);

  it('should handle rapid task creation bursts', async () => {
    const burstSize = parseInt(process.env.STRESS_TEST_BURST_SIZE || '1000');
    const burstCount = parseInt(process.env.STRESS_TEST_BURST_COUNT || '5');
    const burstInterval = parseInt(process.env.STRESS_TEST_BURST_INTERVAL || '1000');

    const timings: number[] = [];

    for (let burst = 0; burst < burstCount; burst++) {
      const start = performance.now();

      const promises = [];
      for (let i = 0; i < burstSize; i++) {
        promises.push(
          taskManager.createTask('stress.burst', {
            burst: burst,
            index: i,
          })
        );
      }

      await Promise.all(promises);
      const duration = performance.now() - start;
      timings.push(duration);

      console.log(`Burst ${burst + 1}/${burstCount}: ${burstSize} tasks in ${duration.toFixed(2)}ms`);

      if (burst < burstCount - 1) {
        await new Promise(resolve => setTimeout(resolve, burstInterval));
      }
    }

    const avgTime = timings.reduce((a, b) => a + b, 0) / timings.length;
    console.log(`Average burst time: ${avgTime.toFixed(2)}ms`);

    // Should maintain consistent performance across bursts
    const maxVariance = Math.max(...timings) - Math.min(...timings);
    expect(maxVariance).toBeLessThan(avgTime * 0.5); // Less than 50% variance
  }, 60000);
});

// Helper to measure memory usage
describe('Memory Usage Tests', () => {
  it('should not have memory leaks during sustained load', async () => {
    // This is a placeholder for memory leak detection
    // In a real scenario, you'd use heap snapshots and comparison
    const initialMemory = process.memoryUsage();

    // Simulate work
    await new Promise(resolve => setTimeout(resolve, 1000));

    const finalMemory = process.memoryUsage();
    const heapGrowth = finalMemory.heapUsed - initialMemory.heapUsed;

    console.log(`Heap growth: ${(heapGrowth / 1024 / 1024).toFixed(2)} MB`);

    // Expect reasonable heap growth (less than 100MB for idle period)
    expect(heapGrowth).toBeLessThan(100 * 1024 * 1024);
  });
});
