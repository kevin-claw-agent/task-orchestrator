export const config = {
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  databaseUrl: process.env.DATABASE_URL || 'postgresql://localhost:5432/task_orchestrator',
  port: parseInt(process.env.PORT || '3002'),
  workerName: process.env.WORKER_NAME || 'worker',
  concurrency: parseInt(process.env.WORKER_CONCURRENCY || '5')
};
