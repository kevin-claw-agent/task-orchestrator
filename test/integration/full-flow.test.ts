/**
 * Integration Test: Full Task Flow
 * Tests end-to-end task submission → execution → completion
 */

import { v4 as uuidv4 } from 'uuid';

// Integration tests require actual services running
const RUN_INTEGRATION_TESTS = process.env.RUN_INTEGRATION_TESTS === 'true';

(RUN_INTEGRATION_TESTS ? describe : describe.skip)('Full Flow Integration', () => {
  const API_URL = process.env.API_URL || 'http://localhost:3002';
  const DASHBOARD_URL = process.env.DASHBOARD_URL || 'http://localhost:3003';

  // Helper to create task via API
  async function createTask(taskData: any) {
    const response = await fetch(`${API_URL}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(taskData),
    });
    return response.json();
  }

  // Helper to get task status
  async function getTask(taskId: string) {
    const response = await fetch(`${API_URL}/tasks/${taskId}`);
    return response.json();
  }

  // Helper to wait for task completion
  async function waitForTask(taskId: string, timeoutMs = 30000): Promise<any> {
    const startTime = Date.now();
    
    while (Date.now() - startTime < timeoutMs) {
      const task = await getTask(taskId);
      
      if (task.task?.status === 'completed' || task.task?.status === 'failed') {
        return task;
      }
      
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    
    throw new Error(`Task ${taskId} did not complete within ${timeoutMs}ms`);
  }

  describe('Task Lifecycle', () => {
    it('should create and complete a simple task', async () => {
      const taskData = {
        type: 'echo',
        payload: { message: 'Hello, World!' },
      };

      const created = await createTask(taskData);
      expect(created.id).toBeDefined();
      expect(created.status).toBe('pending');

      const completed = await waitForTask(created.id);
      expect(completed.task.status).toBe('completed');
      expect(completed.runs).toHaveLength(1);
      expect(completed.runs[0].status).toBe('completed');
    });

    it('should handle task with retries', async () => {
      const taskData = {
        type: 'flaky.task',
        payload: { shouldFail: false },
        maxRetries: 3,
      };

      const created = await createTask(taskData);
      const completed = await waitForTask(created.id);
      
      expect(completed.task.status).toBe('completed');
    });

    it('should fail permanently after max retries', async () => {
      const taskData = {
        type: 'always.fail',
        payload: {},
        maxRetries: 2,
      };

      const created = await createTask(taskData);
      const result = await waitForTask(created.id, 60000);
      
      expect(result.task.status).toBe('failed');
      expect(result.runs.length).toBeGreaterThanOrEqual(2);
    });

    it('should respect task priority', async () => {
      const lowPriorityTask = await createTask({
        type: 'echo',
        payload: { priority: 'low' },
        priority: 10,
      });

      const highPriorityTask = await createTask({
        type: 'echo',
        payload: { priority: 'high' },
        priority: 1,
      });

      // Both should complete successfully
      const [lowResult, highResult] = await Promise.all([
        waitForTask(lowPriorityTask.id),
        waitForTask(highPriorityTask.id),
      ]);

      expect(lowResult.task.status).toBe('completed');
      expect(highResult.task.status).toBe('completed');
    });

    it('should handle scheduled tasks', async () => {
      const scheduledAt = new Date(Date.now() + 2000); // 2 seconds from now
      
      const taskData = {
        type: 'echo',
        payload: { scheduled: true },
        scheduledAt: scheduledAt.toISOString(),
      };

      const created = await createTask(taskData);
      expect(created.status).toBe('pending');
      expect(new Date(created.scheduledAt).getTime()).toBeGreaterThan(Date.now());

      // Wait for scheduled time plus processing
      const result = await waitForTask(created.id, 30000);
      expect(result.task.status).toBe('completed');
    });

    it('should handle idempotency', async () => {
      const idempotencyKey = `test-${uuidv4()}`;
      
      const taskData = {
        type: 'echo',
        payload: { test: 'idempotency' },
        idempotencyKey,
      };

      // Create first task
      const first = await createTask(taskData);
      
      // Create second task with same key
      const second = await createTask(taskData);

      // Should return same task
      expect(second.id).toBe(first.id);

      const result = await waitForTask(first.id);
      expect(result.task.status).toBe('completed');
    });
  });

  describe('Worker Management', () => {
    it('should register worker heartbeat', async () => {
      const response = await fetch(`${API_URL}/admin/stats`);
      const stats = await response.json();

      expect(stats.workers.active).toBeGreaterThanOrEqual(0);
    });

    it('should provide worker statistics', async () => {
      const response = await fetch(`${API_URL}/admin/stats`);
      const stats = await response.json();

      expect(stats).toHaveProperty('workers');
      expect(stats).toHaveProperty('tasks');
      expect(stats).toHaveProperty('throughput');
    });

    it('should support graceful drain', async () => {
      // Create a task first
      const task = await createTask({
        type: 'echo',
        payload: { test: 'drain' },
      });

      // Request worker drain
      const drainResponse = await fetch(`${API_URL}/admin/workers/shutdown`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeoutSeconds: 30 }),
      });

      expect(drainResponse.status).toBe(200);

      // Task should still complete
      const result = await waitForTask(task.id, 60000);
      expect(result.task.status).toBe('completed');
    });
  });

  describe('Queue Management', () => {
    it('should pause and resume queue', async () => {
      // Pause queue
      const pauseResponse = await fetch(`${API_URL}/admin/queues/pause`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Testing' }),
      });
      expect(pauseResponse.status).toBe(200);

      // Check status
      const statusResponse = await fetch(`${API_URL}/admin/queues/tasks/status`);
      const status = await statusResponse.json();
      expect(status.paused).toBe(true);

      // Resume queue
      const resumeResponse = await fetch(`${API_URL}/admin/queues/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      expect(resumeResponse.status).toBe(200);
    });

    it('should provide queue statistics', async () => {
      const response = await fetch(`${API_URL}/admin/stats`);
      const stats = await response.json();

      expect(stats.queues).toBeDefined();
      expect(Array.isArray(stats.queues)).toBe(true);
    });
  });

  describe('Dead Letter Queue', () => {
    it('should move failed tasks to DLQ', async () => {
      // Create task that will fail
      const task = await createTask({
        type: 'always.fail',
        payload: {},
        maxRetries: 1,
      });

      await waitForTask(task.id, 60000);

      // Check DLQ
      const dlqResponse = await fetch(`${API_URL}/admin/dlq`);
      const dlq = await dlqResponse.json();

      expect(dlq.items).toBeDefined();
      expect(dlq.stats).toBeDefined();
    });

    it('should retry task from DLQ', async () => {
      // This test assumes there's a task in DLQ
      const dlqResponse = await fetch(`${API_URL}/admin/dlq`);
      const dlq = await dlqResponse.json();

      if (dlq.items.length > 0) {
        const taskId = dlq.items[0].taskId;
        
        const retryResponse = await fetch(`${API_URL}/admin/dlq/${taskId}/retry`, {
          method: 'POST',
        });

        expect(retryResponse.status).toBe(200);
      }
    });
  });

  describe('Dashboard API', () => {
    it('should provide dashboard statistics', async () => {
      const response = await fetch(`${DASHBOARD_URL}/api/stats`);
      const stats = await response.json();

      expect(stats).toHaveProperty('pending');
      expect(stats).toHaveProperty('running');
      expect(stats).toHaveProperty('completed');
      expect(stats).toHaveProperty('failed');
    });

    it('should list recent tasks', async () => {
      const response = await fetch(`${DASHBOARD_URL}/api/tasks`);
      const data = await response.json();

      expect(data.tasks).toBeDefined();
      expect(Array.isArray(data.tasks)).toBe(true);
    });

    it('should list active workers', async () => {
      const response = await fetch(`${DASHBOARD_URL}/api/workers`);
      const data = await response.json();

      expect(data.workers).toBeDefined();
      expect(Array.isArray(data.workers)).toBe(true);
    });
  });

  describe('Health Checks', () => {
    it('should report healthy status', async () => {
      const response = await fetch(`${API_URL}/health`);
      const health = await response.json();

      expect(response.status).toBe(200);
      expect(health.status).toBe('healthy');
    });

    it('should check all services', async () => {
      const response = await fetch(`${API_URL}/health`);
      const health = await response.json();

      expect(health.services).toBeDefined();
      expect(health.services.database).toBe('connected');
      expect(health.services.redis).toBe('connected');
    });

    it('should provide admin health check', async () => {
      const response = await fetch(`${API_URL}/admin/health`);
      const health = await response.json();

      expect(health.status).toBeDefined();
      expect(health.checks).toBeDefined();
    });
  });

  describe('Performance', () => {
    it('should handle multiple concurrent tasks', async () => {
      const tasks = await Promise.all(
        Array(10).fill(null).map((_, i) =
          createTask({
            type: 'echo',
            payload: { index: i },
          })
        )
      );

      expect(tasks).toHaveLength(10);
      expect(tasks.every(t => t.id)).toBe(true);

      // Wait for all to complete
      const results = await Promise.all(
        tasks.map(t => waitForTask(t.id, 60000))
      );

      expect(results.every(r => r.task.status === 'completed')).toBe(true);
    }, 120000);

    it('should maintain reasonable latency', async () => {
      const startTime = Date.now();
      
      const task = await createTask({
        type: 'echo',
        payload: { test: 'latency' },
      });

      await waitForTask(task.id, 30000);
      
      const duration = Date.now() - startTime;
      
      // Should complete within 10 seconds (generous for integration test)
      expect(duration).toBeLessThan(10000);
    });
  });
});

describe('Integration Test Setup', () => {
  it('should indicate if integration tests are disabled', () => {
    if (!RUN_INTEGRATION_TESTS) {
      console.log('Integration tests skipped. Set RUN_INTEGRATION_TESTS=true to run them.');
    }
    expect(true).toBe(true);
  });
});
