import express from 'express';
import apiRouter from './api';
import adminRouter from './api/admin';
import metricsRouter from './metrics/server';
import { startDashboard } from './dashboard';
import { startMetricsCollection } from './metrics';
import { CronJobScheduler } from './queue';

const app = express();
app.use(express.json());

// Mount routes
app.use('/', apiRouter);
app.use('/admin', adminRouter);
app.use('/', metricsRouter);

// Start additional services
if (process.env.ENABLE_DASHBOARD === 'true') {
  startDashboard();
}

if (process.env.ENABLE_METRICS !== 'false') {
  startMetricsCollection();
}

// Load cron jobs on startup
const cronScheduler = new CronJobScheduler();
cronScheduler.loadActiveCronJobs().catch(console.error);

const PORT = process.env.PORT || 3002;

app.listen(PORT, () => {
  console.log(`[Main] Task Orchestrator API running on port ${PORT}`);
  console.log(`[Main] Health check: http://localhost:${PORT}/health`);
  console.log(`[Main] Metrics: http://localhost:${PORT}/metrics`);
});

export default app;
