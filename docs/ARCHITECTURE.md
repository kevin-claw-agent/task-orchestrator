# Task Orchestrator Architecture

## Overview

The Task Orchestrator is a distributed task processing framework designed for production workloads. It supports multiple worker runtimes (Node.js and Python), provides reliable task execution with retries, and offers comprehensive monitoring capabilities.

## System Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              Client Layer                                    │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────┐ │
│  │  REST API   │  │  CLI Tool   │  │   Web UI    │  │  Scheduled/Cron     │ │
│  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘  └──────────┬──────────┘ │
└─────────┼────────────────┼────────────────┼────────────────────┼────────────┘
          │                │                │                    │
          └────────────────┴────────────────┴────────────────────┘
                                    │
                    ┌───────────────▼───────────────┐
                    │        API Gateway            │
                    │      (Express Server)         │
                    │         Port 3002             │
                    └───────────────┬───────────────┘
                                    │
        ┌───────────────────────────┼───────────────────────────┐
        │                           │                           │
┌───────▼───────┐        ┌──────────▼──────────┐    ┌──────────▼──────────┐
│   PostgreSQL  │        │       Redis         │    │   Prometheus        │
│   (State)     │        │     (Queue/Broker)  │    │   (Metrics)         │
│               │        │                     │    │                     │
│ - tasks       │        │ - BullMQ queues     │    │ - Custom metrics    │
│ - task_runs   │        │ - Delayed jobs      │    │ - Node.js metrics   │
│ - workers     │        │ - Rate limiting     │    │                     │
│ - idempotency │        │ - Pub/Sub           │    │                     │
└───────────────┘        └──────────┬──────────┘    └─────────────────────┘
                                    │
        ┌───────────────────────────┼───────────────────────────┐
        │                           │                           │
┌───────▼───────┐        ┌──────────▼──────────┐    ┌──────────▼──────────┐
│  Node.js      │        │  Python Worker      │    │  Node.js Worker     │
│  Worker       │        │  Runtime            │    │  (Additional)       │
│               │        │                     │    │                     │
│ - HTTP API    │        │ - HTTP API Client   │    │ - Task handlers     │
│ - BullMQ      │        │ - Redis BRPOP       │    │ - Heartbeat         │
│ - Handlers    │        │ - Async handlers    │    │ - Metrics           │
└───────────────┘        └─────────────────────┘    └─────────────────────┘
                                    │
                    ┌───────────────▼───────────────┐
                    │      Dashboard Server         │
                    │      (Express + SSE)          │
                    │         Port 3003             │
                    │                               │
                    │  ┌─────────────────────────┐  │
                    │  │  Real-time Updates      │  │
                    │  │  - Task statistics      │  │
                    │  │  - Worker status        │  │
                    │  │  - Queue metrics        │  │
                    │  └─────────────────────────┘  │
                    └───────────────────────────────┘
```

## Component Interactions

### 1. Task Creation Flow

```
Client → API → PostgreSQL (create task record)
              ↓
              Redis (add to BullMQ queue)
              ↓
              Return task ID to client
```

### 2. Task Execution Flow

```
Worker → Redis (poll for task)
       ↓
       PostgreSQL (update status to 'running', create run record)
       ↓
       Execute handler
       ↓
       PostgreSQL (update status, record result)
       ↓
       Report completion to API (Python workers)
```

### 3. Heartbeat Flow

```
Worker → API (/workers/heartbeat)
       ↓
       PostgreSQL (update workers table)
```

### 4. Dashboard Updates

```
Dashboard Server → PostgreSQL (poll stats)
                 ↓
                 SSE (push to connected clients)
```

## Data Flow

### Task State Machine

```
┌─────────┐    create     ┌─────────┐    process     ┌─────────┐
│  START  │──────────────▶│ PENDING │───────────────▶│ RUNNING │
└─────────┘               └────┬────┘                └────┬────┘
                               │                         │
                               │ cancel                  │ complete
                               ▼                         ▼
                         ┌──────────┐              ┌──────────┐
                         │CANCELLED │              │COMPLETED │
                         └──────────┘              └────┬─────┘
                                                        │
                               fail (max retries)       │
                               ┌────────────────────────┘
                               ▼
                         ┌──────────┐
                         │  FAILED  │
                         └────┬─────┘
                              │
                              │ move to DLQ
                              ▼
                         ┌──────────┐
                         │   DLQ    │────── retry ────┐
                         └──────────┘                 │
                                                      ▼
                                                ┌──────────┐
                                                │ PENDING  │
                                                └──────────┘
```

### Idempotency Flow

```
Create Task → Check idempotency_keys table
            │
            ├─ Key exists → Return existing task
            │
            └─ Key doesn't exist
                  ↓
              BEGIN TRANSACTION
                  ↓
              Insert task
                  ↓
              Insert idempotency key (with expiry)
                  ↓
              COMMIT
                  ↓
              Add to queue
```

## Database Schema

### Core Tables

#### tasks
- Stores task definitions and current state
- Primary source of truth for task status
- Indexed by status, type, and scheduled_at for efficient querying

#### task_runs
- Records each execution attempt
- Tracks duration, input/output, and errors
- Supports debugging and performance analysis

#### workers
- Worker registration and heartbeat tracking
- Enables worker discovery and health monitoring
- Supports graceful drain operations

#### idempotency_keys
- Deduplication control
- 24-hour expiration for automatic cleanup
- Prevents duplicate task execution

#### cron_jobs
- Recurring job configuration
- Timezone support for global deployments
- Last/next run tracking

## Worker Runtimes

### Node.js Worker

**Strengths:**
- Native BullMQ integration
- Shared code with API server
- TypeScript support

**Architecture:**
```
BullMQ Worker → Handler Registry → Task Execution
                     ↑
              registerHandler()
```

**Communication:**
- Direct BullMQ connection to Redis
- Direct PostgreSQL connection for state updates

### Python Worker

**Strengths:**
- Python ecosystem access (ML, data processing)
- Async/await support
- Lightweight runtime

**Architecture:**
```
Redis BRPOP → Task Parser → Handler Registry → Task Execution
                                                ↓
                                          HTTP POST to API
```

**Communication:**
- Redis BRPOP for task consumption
- HTTP API for state updates (simplifies deployment)

## Queue Architecture

### BullMQ Integration

```
┌─────────────────────────────────────────────────────────┐
│                      Redis                               │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  │
│  │  tasks:wait  │  │ tasks:active │  │ tasks:delay  │  │
│  │  (pending)   │  │ (running)    │  │ (scheduled)  │  │
│  └──────────────┘  └──────────────┘  └──────────────┘  │
│                                                         │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  │
│  │ tasks:completed│ │  tasks:failed  │ │  events      │  │
│  └──────────────┘  └──────────────┘  └──────────────┘  │
└─────────────────────────────────────────────────────────┘
```

### Priority Queue Implementation

```
Score = priority * 1000000000000 + timestamp

Priority 1, Time 1234567890 → Score = 10000000000001234567890
Priority 5, Time 1234567890 → Score = 50000000000001234567890

Lower score = higher priority, FIFO within same priority
```

### Delayed Jobs

```
BullMQ Delayed Set → Redis ZSET (sorted by timestamp)
                          ↓
                    Scheduler checks periodically
                          ↓
                    Move to active queue when due
```

## Scaling Patterns

### Horizontal Scaling

```
┌─────────────────────────────────────────────────────────┐
│                      Load Balancer                       │
└───────────────┬─────────────────────────┬───────────────┘
                │                         │
        ┌───────▼───────┐         ┌───────▼───────┐
        │  API Server 1 │         │  API Server 2 │
        └───────┬───────┘         └───────┬───────┘
                │                         │
                └───────────┬─────────────┘
                            │
                    ┌───────▼───────┐
                    │     Redis     │
                    └───────┬───────┘
                            │
        ┌───────────────────┼───────────────────┐
        │                   │                   │
┌───────▼───────┐   ┌───────▼───────┐   ┌───────▼───────┐
│  Worker Pod 1 │   │  Worker Pod 2 │   │  Worker Pod N │
└───────────────┘   └───────────────┘   └───────────────┘
```

### Queue Partitioning

For high-throughput scenarios:

```
Tasks → Router → Queue:emails    → Email Workers
              → Queue:images    → Image Workers
              → Queue:reports   → Report Workers
```

## Monitoring Architecture

### Metrics Collection

```
┌─────────────┐     ┌─────────────┐     ┌─────────────┐
│  Workers    │────▶│ Prometheus  │◀────│  API Server │
└─────────────┘     │  (Metrics)  │     └─────────────┘
                    └──────┬──────┘
                           │
                    ┌──────▼──────┐
                    │   Grafana   │
                    │  (Dashboard)│
                    └─────────────┘
```

### Key Metrics

| Metric | Type | Description |
|--------|------|-------------|
| `tasks_created_total` | Counter | Total tasks created |
| `tasks_completed_total` | Counter | Tasks completed successfully |
| `tasks_failed_total` | Counter | Tasks failed permanently |
| `task_duration_seconds` | Histogram | Task execution duration |
| `queue_depth` | Gauge | Current queue size |
| `workers_active` | Gauge | Active worker count |

## Security Considerations

### API Security
- Authentication via API keys (not implemented in base version)
- Rate limiting via RateLimiter class
- Input validation via Zod schemas

### Worker Security
- Worker registration with unique IDs
- Heartbeat timeout detection
- Graceful drain for safe shutdown

### Data Security
- Idempotency keys prevent duplicate execution
- Task payload encryption (application-specific)
- Database connection pooling

## Performance Characteristics

### Throughput
- Single Node.js worker: ~100-500 tasks/second (depending on task complexity)
- Python worker: ~50-200 tasks/second
- Horizontal scaling adds linear capacity

### Latency
- Task creation: ~10-50ms
- Queue overhead: ~5-20ms
- Task execution: Depends on handler

### Memory Usage
- API Server: ~100-200MB base
- Node.js Worker: ~50-150MB + task payload size
- Python Worker: ~50-100MB + task payload size

## Extending the System

### Adding New Worker Types

1. **Create new runtime package:**
   ```
   workers/go/
   ├── Dockerfile
   ├── go.mod
   ├── main.go
   └── handlers/
   ```

2. **Implement required interfaces:**
   - Task polling (Redis or HTTP)
   - Heartbeat reporting
   - Result reporting
   - Handler registration

3. **Update configuration:**
   ```json
   {
     "workers": {
       "go": { "runtime": "go", "concurrency": 10 }
     }
   }
   ```

### Adding Queue Features

1. **Implement new queue class:**
   ```typescript
   export class CustomQueue {
     // Custom implementation
   }
   ```

2. **Register in queue module**
3. **Add API endpoints**
4. **Update dashboard**

## Deployment Patterns

### Development
```
docker-compose up
```

### Production (Kubernetes)
```
api-deployment: 3 replicas
worker-deployment: Auto-scaling 5-50 pods
dashboard-deployment: 2 replicas
```

### Multi-Region
```
Region 1: Primary (write)
Region 2: Read replica + workers
         └── Async replication ──┐
                                 ▼
                          Region 1 PostgreSQL
```

## Troubleshooting Guide

### High Queue Depth
- Scale up workers
- Check for slow handlers
- Verify no deadlocks

### Worker Disconnections
- Check Redis connection
- Verify heartbeat interval
- Check network stability

### Database Performance
- Add indexes if missing
- Check connection pool size
- Monitor slow queries

### Task Failures
- Check handler errors
- Verify task payload format
- Review retry configuration
