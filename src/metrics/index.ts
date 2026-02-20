import { Registry, Counter, Histogram, Gauge, collectDefaultMetrics } from 'prom-client';
import { pg } from '../task-api';

// Create a Registry to register metrics
export const register = new Registry();

// Enable default metrics (CPU, memory, etc.)
collectDefaultMetrics({ register });

// Task counters
export const taskCreatedCounter = new Counter({
  name: 'task_orchestrator_tasks_created_total',
  help: 'Total number of tasks created',
  labelNames: ['type'],
  registers: [register]
});

export const taskCompletedCounter = new Counter({
  name: 'task_orchestrator_tasks_completed_total',
  help: 'Total number of tasks completed',
  labelNames: ['type'],
  registers: [register]
});

export const taskFailedCounter = new Counter({
  name: 'task_orchestrator_tasks_failed_total',
  help: 'Total number of tasks failed',
  labelNames: ['type', 'error_type'],
  registers: [register]
});

export const taskCancelledCounter = new Counter({
  name: 'task_orchestrator_tasks_cancelled_total',
  help: 'Total number of tasks cancelled',
  labelNames: ['type'],
  registers: [register]
});

export const taskRetriesCounter = new Counter({
  name: 'task_orchestrator_task_retries_total',
  help: 'Total number of task retries',
  labelNames: ['type'],
  registers: [register]
});

// Task duration histogram
export const taskDurationHistogram = new Histogram({
  name: 'task_orchestrator_task_duration_seconds',
  help: 'Task execution duration in seconds',
  labelNames: ['type', 'status'],
  buckets: [0.1, 0.5, 1, 2, 5, 10, 30, 60, 120, 300],
  registers: [register]
});

// Queue gauges
export const queueDepthGauge = new Gauge({
  name: 'task_orchestrator_queue_depth',
  help: 'Current number of tasks in queue by status',
  labelNames: ['status'],
  registers: [register]
});

export const queueWaitTimeHistogram = new Histogram({
  name: 'task_orchestrator_queue_wait_seconds',
  help: 'Time tasks spend waiting in queue',
  labelNames: ['type'],
  buckets: [1, 5, 10, 30, 60, 300, 600],
  registers: [register]
});

// Worker gauges
export const workerActiveGauge = new Gauge({
  name: 'task_orchestrator_workers_active',
  help: 'Number of active workers',
  labelNames: ['status'],
  registers: [register]
});

export const workerTasksGauge = new Gauge({
  name: 'task_orchestrator_worker_tasks',
  help: 'Number of tasks being processed by worker',
  labelNames: ['worker_id'],
  registers: [register]
});

// Success rate gauge
export const taskSuccessRateGauge = new Gauge({
  name: 'task_orchestrator_success_rate',
  help: 'Task success rate (0-1)',
  labelNames: ['window'], // 1m, 5m, 1h
  registers: [register]
});

// API metrics
export const apiRequestCounter = new Counter({
  name: 'task_orchestrator_api_requests_total',
  help: 'Total API requests',
  labelNames: ['method', 'endpoint', 'status'],
  registers: [register]
});

export const apiRequestDuration = new Histogram({
  name: 'task_orchestrator_api_request_duration_seconds',
  help: 'API request duration',
  labelNames: ['method', 'endpoint'],
  buckets: [0.01, 0.05, 0.1, 0.5, 1, 2, 5],
  registers: [register]
});

// Update queue depth metrics
export async function updateQueueMetrics(): Promise<void> {
  try {
    const [
      pendingResult,
      runningResult,
      completedResult,
      failedResult
    ] = await Promise.all([
      pg.query("SELECT COUNT(*) FROM tasks WHERE status = 'pending'"),
      pg.query("SELECT COUNT(*) FROM tasks WHERE status = 'running'"),
      pg.query("SELECT COUNT(*) FROM tasks WHERE status = 'completed' AND updated_at > NOW() - INTERVAL '1 hour'"),
      pg.query("SELECT COUNT(*) FROM tasks WHERE status = 'failed' AND updated_at > NOW() - INTERVAL '1 hour'")
    ]);

    queueDepthGauge.set({ status: 'pending' }, parseInt(pendingResult.rows[0].count));
    queueDepthGauge.set({ status: 'running' }, parseInt(runningResult.rows[0].count));
    queueDepthGauge.set({ status: 'completed_1h' }, parseInt(completedResult.rows[0].count));
    queueDepthGauge.set({ status: 'failed_1h' }, parseInt(failedResult.rows[0].count));
  } catch (error) {
    console.error('[Metrics] Error updating queue metrics:', error);
  }
}

// Update worker metrics
export async function updateWorkerMetrics(): Promise<void> {
  try {
    const [
      activeResult,
      drainingResult
    ] = await Promise.all([
      pg.query("SELECT COUNT(*) FROM workers WHERE status = 'active' AND last_heartbeat > NOW() - INTERVAL '2 minutes'"),
      pg.query("SELECT COUNT(*) FROM workers WHERE status = 'draining'")
    ]);

    workerActiveGauge.set({ status: 'active' }, parseInt(activeResult.rows[0].count));
    workerActiveGauge.set({ status: 'draining' }, parseInt(drainingResult.rows[0].count));
  } catch (error) {
    console.error('[Metrics] Error updating worker metrics:', error);
  }
}

// Update success rate metrics
export async function updateSuccessRateMetrics(): Promise<void> {
  try {
    const windows = [
      { label: '1m', interval: '1 minute' },
      { label: '5m', interval: '5 minutes' },
      { label: '1h', interval: '1 hour' }
    ];

    for (const window of windows) {
      const result = await pg.query(`
        SELECT 
          COUNT(*) FILTER (WHERE status = 'completed') as completed,
          COUNT(*) FILTER (WHERE status = 'failed') as failed,
          COUNT(*) as total
        FROM tasks 
        WHERE updated_at > NOW() - INTERVAL '${window.interval}'
      `);

      const { completed, total } = result.rows[0];
      const rate = total > 0 ? parseInt(completed) / parseInt(total) : 1;
      taskSuccessRateGauge.set({ window: window.label }, rate);
    }
  } catch (error) {
    console.error('[Metrics] Error updating success rate metrics:', error);
  }
}

// Record task completion
export function recordTaskCompletion(
  type: string, 
  durationMs: number, 
  success: boolean,
  errorType?: string
): void {
  const durationSeconds = durationMs / 1000;
  const status = success ? 'success' : 'failure';
  
  taskDurationHistogram.observe({ type, status }, durationSeconds);
  
  if (success) {
    taskCompletedCounter.inc({ type });
  } else {
    taskFailedCounter.inc({ type, error_type: errorType || 'unknown' });
  }
}

// Record task creation
export function recordTaskCreation(type: string): void {
  taskCreatedCounter.inc({ type });
}

// Record API request
export function recordApiRequest(
  method: string, 
  endpoint: string, 
  statusCode: number,
  durationSeconds: number
): void {
  apiRequestCounter.inc({ method, endpoint, status: statusCode.toString() });
  apiRequestDuration.observe({ method, endpoint }, durationSeconds);
}

// Start periodic metric updates
export function startMetricsCollection(): void {
  // Update queue metrics every 10 seconds
  setInterval(updateQueueMetrics, 10000);
  
  // Update worker metrics every 30 seconds
  setInterval(updateWorkerMetrics, 30000);
  
  // Update success rate every minute
  setInterval(updateSuccessRateMetrics, 60000);
  
  console.log('[Metrics] Collection started');
}

// Alert rules configuration (for Prometheus AlertManager)
export const alertRules = `
groups:
  - name: task_orchestrator
    rules:
      - alert: HighQueueDepth
        expr: task_orchestrator_queue_depth{status="pending"} > 1000
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "High queue depth detected"
          description: "Queue has {{ $value }} pending tasks"
      
      - alert: LowSuccessRate
        expr: task_orchestrator_success_rate{window="5m"} < 0.95
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "Low task success rate"
          description: "Success rate is {{ $value | humanizePercentage }}"
      
      - alert: NoActiveWorkers
        expr: task_orchestrator_workers_active{status="active"} == 0
        for: 2m
        labels:
          severity: critical
        annotations:
          summary: "No active workers"
          description: "No workers have reported heartbeat in 2 minutes"
      
      - alert: TaskProcessingSlow
        expr: rate(task_orchestrator_tasks_completed_total[5m]) < 1
        for: 10m
        labels:
          severity: warning
        annotations:
          summary: "Task processing is slow"
          description: "Less than 1 task completed per second"
      
      - alert: HighFailureRate
        expr: |
          (
            rate(task_orchestrator_tasks_failed_total[5m]) /
            rate(task_orchestrator_tasks_completed_total[5m])
          ) > 0.1
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "High failure rate"
          description: "Failure rate is {{ $value | humanizePercentage }}"
`;
