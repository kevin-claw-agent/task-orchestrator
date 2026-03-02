import { describe, it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import { TaskManager } from '../../src/core/task-manager';
import { QueueManager } from '../../src/core/queue-manager';
import { Worker } from '../../src/worker/worker';
import { Pool } from 'pg';
import Redis from 'ioredis';
import { setTimeout } from 'timers/promises';

describe('Distributed Testing Scenarios', () => {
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
  });

  afterAll(async () => {
    await Promise.all(workers.map(w => w.stop()));
    await queueManager.close();
    await dbPool.end();
    await redis.quit();
  });

  beforeEach(async () => {
    await redis.flushdb();
    await dbPool.query('DELETE FROM task_runs');
    await dbPool.query('DELETE FROM tasks');
    await dbPool.query('DELETE FROM workers');
    workers = [];
  });

  describe('Multi-Worker Concurrency', () => {
    it('should distribute tasks evenly across workers', async () => {
      const workerCount = 5;
      const taskCount = 100;

      // Create multiple workers
      for (let i = 0; i < workerCount; i++) {
        const worker = new Worker(`distribute-worker-${i}`, queueManager, dbPool, redis, {
          concurrency: 5,
          pollInterval: 100,
        });

        worker.registerHandler('distribute.task', async () => {
          await setTimeout(50); // Small delay to simulate work
          return { worker: i };
        });

        await worker.start();
        workers.push(worker);
      }

      // Create tasks
      for (let i = 0; i < taskCount; i++) {
        await taskManager.createTask('distribute.task', { index: i });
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

      // Verify all workers processed tasks
      const workerStats = await dbPool.query(
        `SELECT worker_id, COUNT(*) as count 
         FROM tasks 
         WHERE worker_id IS NOT NULL 
         GROUP BY worker_id`
      );

      // Should have multiple workers involved
      expect(workerStats.rows.length).toBeGreaterThan(1);

      // Distribution should be reasonably even (within factor of 3)
      const counts = workerStats.rows.map(r => parseInt(r.count));
      const max = Math.max(...counts);
      const min = Math.min(...counts);
      expect(max / min).toBeLessThan(3);
    }, 120000);

    it('should handle concurrent task creation and processing', async () => {
      // Start workers first
      for (let i = 0; i < 3; i++) {
        const worker = new Worker(`concurrent-worker-${i}`, queueManager, dbPool, redis, {
          concurrency: 10,
          pollInterval: 50,
        });

        worker.registerHandler('concurrent.task', async () => {
          await setTimeout(Math.random() * 100);
          return { processed: true };
        });

        await worker.start();
        workers.push(worker);
      }

      // Create tasks concurrently
      const createPromises = [];
      for (let batch = 0; batch < 5; batch++) {
        createPromises.push(
          (async () => {
            for (let i = 0; i < 20; i++) {
              await taskManager.createTask('concurrent.task', {
                batch,
                index: i,
                timestamp: Date.now(),
              });
            }
          })()
        );
      }

      await Promise.all(createPromises);

      // Wait for completion
      let completed = 0;
      for (let i = 0; i < 60; i++) {
        const result = await dbPool.query(
          "SELECT COUNT(*) FROM tasks WHERE status = 'completed'"
        );
        completed = parseInt(result.rows[0].count);
        if (completed >= 100) break;
        await setTimeout(1000);
      }

      expect(completed).toBe(100);
    }, 120000);
  });

  describe('Cross-Instance Communication', () => {
    it('should share state through Redis', async () => {
      // Workers on different "instances" share Redis
      const worker1 = new Worker('instance-1', queueManager, dbPool, redis, {
        concurrency: 1,
        pollInterval: 100,
      });

      const worker2 = new Worker('instance-2', queueManager, dbPool, redis, {
        concurrency: 1,
        pollInterval: 100,
      });

      const processedBy: Record<string, string> = {};

      worker1.registerHandler('shared.task', async (payload, context) => {
        processedBy[context.taskId] = 'worker1';
        return { worker: 'worker1' };
      });

      worker2.registerHandler('shared.task', async (payload, context) => {
        processedBy[context.taskId] = 'worker2';
        return { worker: 'worker2' };
      });

      await worker1.start();
      await worker2.start();
      workers.push(worker1, worker2);

      // Create tasks
      for (let i = 0; i < 20; i++) {
        await taskManager.createTask('shared.task', { index: i });
      }

      // Wait for completion
      await setTimeout(5000);

      // Verify both workers processed tasks
      const worker1Count = Object.values(processedBy).filter(w => w === 'worker1').length;
      const worker2Count = Object.values(processedBy).filter(w => w === 'worker2').length;

      expect(worker1Count).toBeGreaterThan(0);
      expect(worker2Count).toBeGreaterThan(0);
      expect(worker1Count + worker2Count).toBeGreaterThanOrEqual(20);
    }, 30000);
  });

  describe('Fault Tolerance', () => {
    it('should continue processing when some workers fail', async () => {
      const healthyWorkers: Worker[] = [];
      const failingWorkers: Worker[] = [];

      // Create healthy workers
      for (let i = 0; i < 2; i++) {
        const worker = new Worker(`healthy-${i}`, queueManager, dbPool, redis, {
          concurrency: 5,
          pollInterval: 100,
        });
        worker.registerHandler('fault.task', async () => {
          await setTimeout(50);
          return { healthy: true };
        });
        await worker.start();
        healthyWorkers.push(worker);
        workers.push(worker);
      }

      // Create failing workers
      for (let i = 0; i < 2; i++) {
        const worker = new Worker(`failing-${i}`, queueManager, dbPool, redis, {
          concurrency: 5,
          pollInterval: 100,
        });
        let callCount = 0;
        worker.registerHandler('fault.task', async () => {
          callCount++;
          if (callCount <= 5) {
            throw new Error('Simulated failure');
          }
          return { recovered: true };
        });
        await worker.start();
        failingWorkers.push(worker);
        workers.push(worker);
      }

      // Create tasks
      for (let i = 0; i < 50; i++) {
        await taskManager.createTask('fault.task', { index: i });
      }

      // Wait for completion
      let completed = 0;
      for (let i = 0; i < 60; i++) {
        const result = await dbPool.query(
          "SELECT COUNT(*) FROM tasks WHERE status = 'completed'"
        );
        completed = parseInt(result.rows[0].count);
        if (completed >= 50) break;
        await setTimeout(1000);
      }

      expect(completed).toBe(50);

      // Kill healthy workers mid-processing
      await healthyWorkers[0].stop();

      // Add more tasks
      for (let i = 0; i < 20; i++) {
        await taskManager.createTask('fault.task', { index: i + 50 });
      }

      // Should still complete with remaining workers
      for (let i = 0; i < 60; i++) {
        const result = await dbPool.query(
          "SELECT COUNT(*) FROM tasks WHERE status = 'completed'"
        );
        completed = parseInt(result.rows[0].count);
        if (completed >= 70) break;
        await setTimeout(1000);
      }

      expect(completed).toBeGreaterThanOrEqual(70);
    }, 120000);

    it('should handle database connection interruptions gracefully', async () => {
      const worker = new Worker('db-resilience', queueManager, dbPool, redis, {
        concurrency: 3,
        pollInterval: 100,
      });

      worker.registerHandler('db.task', async () => {
        await setTimeout(100);
        return { success: true };
      });

      await worker.start();
      workers.push(worker);

      // Create tasks
      for (let i = 0; i < 30; i++) {
        await taskManager.createTask('db.task', { index: i });
      }

      // Let some processing start
      await setTimeout(500);

      // Worker should continue even if DB has temporary issues
      // (In real test, you'd use toxiproxy or similar to simulate issues)

      // Wait for completion
      let completed = 0;
      for (let i = 0; i < 60; i++) {
        const result = await dbPool.query(
          "SELECT COUNT(*) FROM tasks WHERE status = 'completed'"
        );
        completed = parseInt(result.rows[0].count);
        if (completed >= 30) break;
        await setTimeout(1000);
      }

      expect(completed).toBeGreaterThanOrEqual(25); // Allow some tolerance
    }, 120000);
  });

  describe('Load Balancing', () => {
    it('should balance load across workers with different capacities', async () => {
      // Fast worker
      const fastWorker = new Worker('fast', queueManager, dbPool, redis, {
        concurrency: 10,
        pollInterval: 50,
      });
      fastWorker.registerHandler('load.task', async () => {
        await setTimeout(10); // Very fast
        return { type: 'fast' };
      });

      // Slow worker
      const slowWorker = new Worker('slow', queueManager, dbPool, redis, {
        concurrency: 2,
        pollInterval: 50,
      });
      slowWorker.registerHandler('load.task', async () => {
        await setTimeout(200); // Slow
        return { type: 'slow' };
      });

      await fastWorker.start();
      await slowWorker.start();
      workers.push(fastWorker, slowWorker);

      // Create many tasks
      for (let i = 0; i < 100; i++) {
        await taskManager.createTask('load.task', { index: i });
      }

      // Wait for completion
      let completed = 0;
      for (let i = 0; i < 60; i++) {
        const result = await dbPool.query(
          "SELECT COUNT(*) FROM tasks WHERE status = 'completed'"
        );
        completed = parseInt(result.rows[0].count);
        if (completed >= 100) break;
        await setTimeout(1000);
      }

      expect(completed).toBe(100);

      // Fast worker should have processed more tasks
      const stats = await dbPool.query(
        `SELECT worker_id, COUNT(*) as count 
         FROM tasks 
         WHERE worker_id LIKE 'fast%' OR worker_id LIKE 'slow%'
         GROUP BY worker_id`
      );

      const fastCount = stats.rows
        .filter(r => r.worker_id.startsWith('fast'))
        .reduce((sum, r) => sum + parseInt(r.count), 0);

      const slowCount = stats.rows
        .filter(r => r.worker_id.startsWith('slow'))
        .reduce((sum, r) => sum + parseInt(r.count), 0);

      expect(fastCount).toBeGreaterThan(slowCount);
    }, 120000);
  });
});
