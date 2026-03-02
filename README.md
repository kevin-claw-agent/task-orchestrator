# Distributed Task Orchestrator

A production-ready distributed task orchestration framework with support for Node.js and Python workers, real-time monitoring, and advanced queue features.

## Features

- **Multi-Language Workers**: Support for Node.js and Python task handlers
- **Priority Queues**: Task prioritization with custom scoring
- **Delayed Jobs**: Schedule tasks for future execution
- **Cron Jobs**: Recurring task scheduling with timezone support
- **Dead Letter Queue**: Automatic handling of failed tasks
- **Idempotency**: Prevent duplicate task execution
- **Retry Policies**: Configurable exponential/linear/fixed backoff
- **Real-time Dashboard**: Web UI with live updates via SSE
- **Prometheus Metrics**: Export metrics for monitoring and alerting
- **Admin API**: Worker management, queue control, and statistics

## Architecture

```
┌─────────────┐     ┌─────────────┐     ┌─────────────────┐
│   Client    │────▶│   API       │────▶│   PostgreSQL    │
└─────────────┘     │   (3002)    │     │   (State)       │
                    └──────┬──────┘     └─────────────────┘
                           │
                    ┌──────▼──────┐
                    │    Redis    │
                    │   (Queue)   │
                    └──────┬──────┘
                           │
        ┌──────────────────┼──────────────────┐
        │                  │                  │
   ┌────▼────┐       ┌─────▼─────┐     ┌─────▼─────┐
   │ Node.js │       │  Python   │     │  Python   │
   │ Worker  │       │  Worker   │     │  Worker   │
   └─────────┘       └───────────┘     └───────────┘
        │                  │                  │
        └──────────────────┼──────────────────┘
                           │
                    ┌──────▼──────┐
                    │  Dashboard  │
                    │   (3003)    │
                    └─────────────┘
```

## Quick Start

### Using Docker Compose

```bash
# Clone the repository
git clone https://github.com/kevin-claw-agent/task-orchestrator
cd task-orchestrator

# Start all services
cd docker
docker-compose up -d

# Check service health
docker-compose ps
```

Services will be available at:
- API: http://localhost:3002
- Dashboard: http://localhost:3003
- Prometheus: http://localhost:9090
- Grafana: http://localhost:3004 (admin/admin)

### Manual Setup

```bash
# Install dependencies
npm install

# Setup database
psql -f schema.sql

# Configure environment
cp .env.example .env
# Edit .env with your settings

# Start API server
npm run dev

# Start worker (in another terminal)
npm run worker

# Start dashboard (in another terminal)
npx tsx src/dashboard/index.ts
```

## API Reference

### Task API

#### Create Task
```bash
POST /tasks
Content-Type: application/json

{
  "type": "email.send",
  "payload": { "to": "user@example.com", "subject": "Hello" },
  "priority": 5,
  "maxRetries": 3,
  "scheduledAt": "2024-01-01T00:00:00Z"
}
```

#### Get Task
```bash
GET /tasks/:id
```

#### List Tasks
```bash
GET /tasks?status=pending&type=email.send&limit=10
```

#### Cancel Task
```bash
POST /tasks/:id/cancel
```

### Admin API

#### Worker Management
```bash
# Drain worker (graceful stop)
POST /admin/workers/:id/drain

# Graceful shutdown all workers
POST /admin/workers/shutdown

# Get global statistics
GET /admin/stats
```

#### Queue Control
```bash
# Pause queue
POST /admin/queues/pause

# Resume queue
POST /admin/queues/resume

# Get queue status
GET /admin/queues/:name/status
```

#### Task Cleanup
```bash
# Clean failed tasks
DELETE /admin/tasks/failed?olderThanHours=24

# Clean completed tasks
DELETE /admin/tasks/completed?olderThanHours=168&archive=true
```

#### Dead Letter Queue
```bash
# Get DLQ items
GET /admin/dlq

# Retry a task from DLQ
POST /admin/dlq/:taskId/retry

# Purge old DLQ items
DELETE /admin/dlq?olderThanHours=24
```

## Worker Development

### Node.js Worker

```typescript
import { registerHandler } from './worker';

registerHandler('email.send', async (payload) => {
  // Your task logic here
  await sendEmail(payload.to, payload.subject, payload.body);
  return { sent: true };
});
```

### Python Worker

```python
from task_orchestrator import register_handler

@register_handler("image.process")
async def process_image(payload):
    # Your task logic here
    result = await process(payload["image_url"])
    return {"processed": True, "result": result}

# Run worker
# python -m task_orchestrator.worker
```

## Configuration

### Queue Configuration (`config/queues.json`)

```json
{
  "queues": {
    "tasks": {
      "defaultJobOptions": {
        "attempts": 3,
        "backoff": { "type": "exponential", "delay": 2000 }
      },
      "limiter": { "max": 100, "duration": 1000 }
    }
  }
}
```

### Worker Registration (`config/workers.json`)

```json
{
  "workers": {
    "node": { "runtime": "node", "concurrency": 5 },
    "python": { "runtime": "python", "concurrency": 5 }
  },
  "handlerRegistry": {
    "email.send": { "runtime": "node", "module": "./handlers/email" },
    "image.process": { "runtime": "python", "module": "handlers.image" }
  }
}
```

### Retry Policies (`config/retry.json`)

```json
{
  "retryPolicies": {
    "default": {
      "strategy": "exponential",
      "maxRetries": 3,
      "initialDelayMs": 2000
    },
    "webhook.call": {
      "strategy": "exponential",
      "maxRetries": 10
    }
  }
}
```

## Monitoring

### Prometheus Metrics

Available at `/metrics`:

- `task_orchestrator_tasks_created_total` - Tasks created counter
- `task_orchestrator_tasks_completed_total` - Tasks completed counter
- `task_orchestrator_tasks_failed_total` - Tasks failed counter
- `task_orchestrator_queue_depth` - Current queue depth
- `task_orchestrator_workers_active` - Active worker count
- `task_orchestrator_success_rate` - Task success rate

### Alert Rules

```yaml
- alert: HighQueueDepth
  expr: task_orchestrator_queue_depth{status="pending"} > 1000
  
- alert: LowSuccessRate
  expr: task_orchestrator_success_rate{window="5m"} < 0.95
  
- alert: NoActiveWorkers
  expr: task_orchestrator_workers_active{status="active"} == 0
```

## Database Schema

### Tables

- **tasks**: Task definitions and state
- **task_runs**: Execution records for each attempt
- **workers**: Worker node registration and heartbeats
- **idempotency_keys**: Deduplication control
- **cron_jobs**: Recurring job configurations
- **task_archives**: Completed task archives

## Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://localhost:5432/task_orchestrator` |
| `REDIS_URL` | Redis connection string | `redis://localhost:6379` |
| `PORT` | API server port | `3002` |
| `DASHBOARD_PORT` | Dashboard port | `3003` |
| `WORKER_NAME` | Worker identifier | `worker` |
| `WORKER_CONCURRENCY` | Concurrent task limit | `5` |
| `TASK_API_URL` | API URL for Python workers | `http://localhost:3002` |

## Development

### Development Workflow

We follow [Git Flow](https://nvie.com/posts/a-successful-git-branching-model/) branching strategy:

```
master (production releases)
  ↑
develop (integration)
  ↑
feature/* (feature development)
  ↑
test (staging/testing)
```

#### Branch Structure

- **`master`**: Production-ready code only
- **`develop`**: Integration branch for new features
- **`test`**: Staging/testing environment
- **`feature/*`**: Individual feature branches (e.g., `feature/priority-queues`)
- **`hotfix/*`**: Emergency production fixes
- **`release/*`**: Release preparation branches

#### Getting Started

```bash
# Clone the repository
git clone https://github.com/kevin-claw-agent/task-orchestrator
cd task-orchestrator

# Switch to develop branch
git checkout develop

# Create a feature branch
git checkout -b feature/my-feature develop

# Make changes and commit
npm test
npm run lint
git add .
git commit -m "feat: add new feature"

# Push and create PR
git push origin feature/my-feature
# Create PR to develop branch on GitHub
```

#### Commit Convention

We use [Conventional Commits](https://www.conventionalcommits.org/):

- `feat`: New feature
- `fix`: Bug fix
- `docs`: Documentation changes
- `style`: Code style changes
- `refactor`: Code refactoring
- `perf`: Performance improvements
- `test`: Adding or updating tests
- `chore`: Build process changes
- `ci`: CI/CD changes

Example: `feat(worker): add auto-reload capability`

### Environment Setup

#### Environment Files

The project includes environment-specific configurations:

| File | Environment | Use Case |
|------|-------------|----------|
| `.env.development` | Development | Local development |
| `.env.test` | Testing | Automated test runs |
| `.env.staging` | Staging | Pre-production testing |
| `.env.production` | Production | Live deployment |
| `.env.example` | Template | Copy to create `.env` |

```bash
# Setup for development
cp .env.example .env.development.local
# Edit .env.development.local with your settings

# Setup for testing
cp .env.example .env.test.local
```

### Running Tests

```bash
# Run all tests
npm test

# Run with coverage
npm run test:unit

# Run integration tests
npm run test:integration

# Run stress tests
npm run test:stress

# Run specific test file
npm test -- --testPathPattern='worker.test.ts'

# Watch mode
npm run test:watch
```

#### Python Worker Tests

```bash
cd workers/python
pip install -e ".[dev]"
pytest tests/ -v --cov=task_orchestrator
```

### Build & Deploy

```bash
# Build TypeScript
npm run build

# Build Docker images
docker build -f docker/Dockerfile -t task-orchestrator:latest .
docker build -f docker/Dockerfile.python -t task-orchestrator-python:latest workers/python

# Deploy to Kubernetes
kubectl apply -f k8s/
```

### CI/CD Workflows

| Workflow | Trigger | Purpose |
|----------|---------|---------|
| `ci.yml` | PR to develop/master | Lint, type check, unit tests |
| `test.yml` | Push to develop/test | Full test suite, integration tests |
| `release.yml` | Tag push (v*) | Build, publish Docker images, create release |
| `deploy-k8s.yml` | Release published | Deploy to Kubernetes |
| `pages.yml` | Push to master | Deploy demo site to GitHub Pages |

### Contributing

Please read [CONTRIBUTING.md](./CONTRIBUTING.md) for detailed contribution guidelines.

### Release Process

See [RELEASE.md](./RELEASE.md) for the full release workflow.

## License

MIT
