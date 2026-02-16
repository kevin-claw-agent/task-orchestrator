import express from 'express';
import { createTask, getTask, listTasks, cancelTask } from './task-api';

const app = express();
app.use(express.json());

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'task-orchestrator' });
});

// Create task
app.post('/tasks', async (req, res) => {
  try {
    const { type, payload, priority, maxRetries, timeoutSeconds, idempotencyKey, scheduledAt } = req.body;
    
    if (!type || payload === undefined) {
      return res.status(400).json({ error: 'type and payload are required' });
    }

    const task = await createTask({
      type,
      payload,
      priority,
      maxRetries,
      timeoutSeconds,
      idempotencyKey,
      scheduledAt: scheduledAt ? new Date(scheduledAt) : undefined
    });

    res.status(201).json(task);
  } catch (error) {
    console.error('Error creating task:', error);
    res.status(500).json({ error: 'Failed to create task' });
  }
});

// Get task
app.get('/tasks/:id', async (req, res) => {
  try {
    const task = await getTask(req.params.id);
    if (!task) {
      return res.status(404).json({ error: 'Task not found' });
    }
    res.json(task);
  } catch (error) {
    console.error('Error getting task:', error);
    res.status(500).json({ error: 'Failed to get task' });
  }
});

// List tasks
app.get('/tasks', async (req, res) => {
  try {
    const { status, type, limit, offset } = req.query;
    const tasks = await listTasks({
      status: status as string,
      type: type as string,
      limit: limit ? parseInt(limit as string) : 10,
      offset: offset ? parseInt(offset as string) : 0
    });
    res.json({ tasks, count: tasks.length });
  } catch (error) {
    console.error('Error listing tasks:', error);
    res.status(500).json({ error: 'Failed to list tasks' });
  }
});

// Cancel task
app.post('/tasks/:id/cancel', async (req, res) => {
  try {
    const success = await cancelTask(req.params.id);
    if (!success) {
      return res.status(400).json({ error: 'Cannot cancel task (may not exist or already running)' });
    }
    res.json({ message: 'Task cancelled' });
  } catch (error) {
    console.error('Error cancelling task:', error);
    res.status(500).json({ error: 'Failed to cancel task' });
  }
});

const PORT = process.env.PORT || 3002;
app.listen(PORT, () => {
  console.log(`[API] Task Orchestrator API running on port ${PORT}`);
});

export default app;
