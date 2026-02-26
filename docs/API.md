# Task Orchestrator API Documentation

## Base URLs

| Service | URL | Description |
|---------|-----|-------------|
| Task API | `http://localhost:3002` | Main task management API |
| Admin API | `http://localhost:3002/admin` | Administration and operations |
| Dashboard | `http://localhost:3003` | Real-time monitoring UI |
| Metrics | `http://localhost:3002/metrics` | Prometheus metrics |

## Task API

### Create Task

Creates a new task to be processed by workers.

**Endpoint:** `POST /tasks`

**Headers:**
```
Content-Type: application/json
```

**Request Body:**
```json
{
  "type": "email.send",
  "payload": {
    "to": "user@example.com",
    "subject": "Welcome",
    "body": "Hello!"
  },
  "priority": 5,
  "maxRetries": 3,
  "timeoutSeconds": 300,
  "idempotencyKey": "unique-key-123",
  "scheduledAt": "2024-12-25T09:00:00Z"
}
```

**Fields:**

| Field | Type | Required | Default | Description |
|-------|------|----------|---------|-------------|
| `type` | string | Yes | - | Task type (determines handler) |
| `payload` | object | Yes | - | Task-specific data |
| `priority` | integer | No | 5 | Priority (1-10, lower = higher) |
| `maxRetries` | integer | No | 3 | Maximum retry attempts |
| `timeoutSeconds` | integer | No | 300 | Task timeout in seconds |
| `idempotencyKey` | string | No | - | Prevents duplicate execution |
| `scheduledAt` | ISO 8601 | No | now | Schedule for future execution |

**Response (201 Created):**
```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "type": "email.send",
  "payload": {
    "to": "user@example.com",
    "subject": "Welcome",
    "body": "Hello!"
  },
  "status": "pending",
  "priority": 5,
  "maxRetries": 3,
  "timeoutSeconds": 300,
  "idempotencyKey": "unique-key-123",
  "createdAt": "2024-01-15T10:30:00.000Z",
  "scheduledAt": "2024-12-25T09:00:00.000Z"
}
```

**Error Responses:**
- `400 Bad Request` - Invalid input
- `409 Conflict` - Idempotency key exists (returns existing task)

---

### Get Task

Retrieves task details including execution history.

**Endpoint:** `GET /tasks/:id`

**Response (200 OK):**
```json
{
  "task": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "type": "email.send",
    "payload": {"to": "user@example.com"},
    "status": "completed",
    "priority": 5,
    "max_retries": 3,
    "timeout_seconds": 300,
    "idempotency_key": "unique-key-123",
    "created_at": "2024-01-15T10:30:00.000Z",
    "updated_at": "2024-01-15T10:30:05.000Z",
    "scheduled_at": "2024-01-15T10:30:00.000Z"
  },
  "runs": [
    {
      "id": "660e8400-e29b-41d4-a716-446655440001",
      "task_id": "550e8400-e29b-41d4-a716-446655440000",
      "attempt": 1,
      "worker_id": "worker-1-12345",
      "status": "completed",
      "input": {"to": "user@example.com"},
      "output": {"sent": true, "message_id": "msg-123"},
      "started_at": "2024-01-15T10:30:00.500Z",
      "completed_at": "2024-01-15T10:30:05.000Z",
      "duration_ms": 4500
    }
  ]
}
```

**Error Responses:**
- `404 Not Found` - Task doesn't exist

---

### List Tasks

List tasks with optional filtering.

**Endpoint:** `GET /tasks`

**Query Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| `status` | string | Filter by status (pending, running, completed, failed, cancelled) |
| `type` | string | Filter by task type |
| `limit` | integer | Maximum results (default: 10, max: 100) |
| `offset` | integer | Pagination offset |

**Response (200 OK):**
```json
[
  {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "type": "email.send",
    "status": "completed",
    "priority": 5,
    "created_at": "2024-01-15T10:30:00.000Z"
  }
]
```

---

### Cancel Task

Cancel a pending task.

**Endpoint:** `POST /tasks/:id/cancel`

**Response (200 OK):**
```json
{
  "success": true,
  "message": "Task cancelled"
}
```

**Error Responses:**
- `400 Bad Request` - Task is not pending (already running/completed)
- `404 Not Found` - Task doesn't exist

---

## Admin API

### Worker Management

#### Drain Worker

Gracefully stop a worker from accepting new tasks.

**Endpoint:** `POST /admin/workers/:id/drain`

**Response (200 OK):**
```json
{
  "message": "Worker set to draining mode",
  "worker": {
    "id": "worker-1-12345",
    "status": "draining"
  }
}
```

#### Graceful Shutdown

Drain all workers and wait for tasks to complete.

**Endpoint:** `POST /admin/workers/shutdown`

**Request Body:**
```json
{
  "timeoutSeconds": 60
}
```

**Response (200 OK):**
```json
{
  "message": "Graceful shutdown initiated",
  "timeoutSeconds": 60,
  "status": "draining"
}
```

---

### Statistics

#### Get Global Statistics

**Endpoint:** `GET /admin/stats`

**Response (200 OK):**
```json
{
  "tasks": {
    "byStatus": {
      "pending": 10,
      "running": 5,
      "completed": 1000,
      "failed": 20
    },
    "total": 1035
  },
  "runs": {
    "totalLastHour": 500,
    "avgDurationMs": 2500,
    "completed": 480,
    "failed": 20,
    "successRate": 0.96
  },
  "workers": {
    "active": 5,
    "draining": 1,
    "stale": 0
  },
  "queues": [
    {
      "type": "email.send",
      "pending": 5,
      "running": 2,
      "completed": 500,
      "failed": 10
    }
  ],
  "throughput": {
    "perMinute": 8,
    "per5Minutes": 8.4,
    "perHour": 8.5
  },
  "latency": {
    "p50": 1200,
    "p95": 3500,
    "p99": 5000
  }
}
```

---

### Queue Control

#### Pause Queue

**Endpoint:** `POST /admin/queues/pause`

**Request Body:**
```json
{
  "queueName": "tasks",
  "reason": "Maintenance window"
}
```

**Response (200 OK):**
```json
{
  "message": "Queue tasks paused",
  "queueName": "tasks",
  "reason": "Maintenance window"
}
```

#### Resume Queue

**Endpoint:** `POST /admin/queues/resume`

**Request Body:**
```json
{
  "queueName": "tasks"
}
```

**Response (200 OK):**
```json
{
  "message": "Queue tasks resumed",
  "queueName": "tasks"
}
```

#### Get Queue Status

**Endpoint:** `GET /admin/queues/:name/status`

**Response (200 OK):**
```json
{
  "queueName": "tasks",
  "paused": false,
  "status": "active"
}
```

---

### Task Cleanup

#### Clean Failed Tasks

**Endpoint:** `DELETE /admin/tasks/failed`

**Query Parameters:**
- `olderThanHours` (integer, default: 24)
- `batchSize` (integer, default: 1000)

**Response (200 OK):**
```json
{
  "cleaned": 50,
  "olderThan": "2024-01-14T10:30:00.000Z"
}
```

#### Clean Completed Tasks

**Endpoint:** `DELETE /admin/tasks/completed`

**Query Parameters:**
- `olderThanHours` (integer, default: 168 / 7 days)
- `archive` (boolean, default: false) - Archive before deleting

**Response (200 OK):**
```json
{
  "cleaned": 1000,
  "archived": true,
  "olderThan": "2024-01-08T10:30:00.000Z"
}
```

---

### Dead Letter Queue

#### Get DLQ Items

**Endpoint:** `GET /admin/dlq`

**Query Parameters:**
- `limit` (integer, default: 100)

**Response (200 OK):**
```json
{
  "items": [
    {
      "taskId": "550e8400-e29b-41d4-a716-446655440000",
      "type": "failing.task",
      "payload": {"data": "test"},
      "error": "Connection timeout",
      "attemptCount": 3,
      "diedAt": "2024-01-15T10:00:00.000Z"
    }
  ],
  "stats": {
    "total": 10,
    "byType": {
      "failing.task": 8,
      "other.task": 2
    }
  }
}
```

#### Retry DLQ Task

**Endpoint:** `POST /admin/dlq/:taskId/retry`

**Response (200 OK):**
```json
{
  "message": "Task 550e8400-e29b-41d4-a716-446655440000 retried from DLQ",
  "taskId": "550e8400-e29b-41d4-a716-446655440000"
}
```

#### Purge DLQ

**Endpoint:** `DELETE /admin/dlq`

**Query Parameters:**
- `olderThanHours` (integer, default: 24)

**Response (200 OK):**
```json
{
  "purged": 5,
  "olderThanHours": 24
}
```

---

### Cron Jobs

#### Trigger Cron Job

Manually trigger a scheduled cron job.

**Endpoint:** `POST /admin/cron/:name/trigger`

**Response (200 OK):**
```json
{
  "message": "Cron job daily-report triggered",
  "taskId": "770e8400-e29b-41d4-a716-446655440002"
}
```

---

### Health Check

**Endpoint:** `GET /admin/health`

**Response (200 OK):**
```json
{
  "status": "healthy",
  "checks": [
    { "name": "database", "status": "healthy" },
    { "name": "redis", "status": "healthy" },
    { "name": "workers", "status": "healthy", "count": 5 }
  ]
}
```

**Response (503 Service Unavailable):**
```json
{
  "status": "degraded",
  "checks": [
    { "name": "database", "status": "healthy" },
    { "name": "redis", "status": "unhealthy" }
  ]
}
```

---

## Dashboard WebSocket Protocol

The Dashboard uses Server-Sent Events (SSE) for real-time updates.

### Connect to Event Stream

**Endpoint:** `GET /api/stream`

**Headers:**
```
Accept: text/event-stream
Cache-Control: no-cache
```

### Event Format

Events are sent as SSE messages:

```
data: {"type": "stats", "payload": {...}}

data: {"type": "workers", "payload": [...]}

data: {"type": "tasks", "payload": [...]}

:heartbeat

data: {"type": "stats", "payload": {...}}
```

### Event Types

#### Stats Event

Sent every 2 seconds.

```json
{
  "type": "stats",
  "payload": {
    "pending": 10,
    "running": 5,
    "completed": 1000,
    "failed": 20,
    "activeWorkers": 5,
    "totalProcessed": 1020,
    "completedLastMinute": 8,
    "failedLastMinute": 0
  }
}
```

#### Workers Event

Sent every 5 seconds.

```json
{
  "type": "workers",
  "payload": [
    {
      "id": "worker-1-12345",
      "hostname": "worker-node-1",
      "types": ["email.send", "image.process"],
      "status": "active",
      "last_heartbeat": "2024-01-15T10:30:00.000Z"
    }
  ]
}
```

#### Tasks Event

Sent every 3 seconds.

```json
{
  "type": "tasks",
  "payload": [
    {
      "id": "550e8400-e29b-41d4-a716-446655440000",
      "type": "email.send",
      "status": "running",
      "priority": 5,
      "created_at": "2024-01-15T10:30:00.000Z"
    }
  ]
}
```

### Heartbeat

The server sends heartbeat comments (`:heartbeat`) every 30 seconds to keep the connection alive.

### Reconnection

Clients should:
1. Reconnect automatically on disconnect
2. Handle `Last-Event-ID` header for resuming (not currently implemented)
3. Poll the REST API as fallback

---

## Dashboard REST API

### Get Statistics

**Endpoint:** `GET /api/stats`

Same format as SSE stats event.

### List Tasks

**Endpoint:** `GET /api/tasks`

**Query Parameters:**
- `status` - Filter by status
- `type` - Filter by type
- `limit` - Maximum results (default: 50)

### List Workers

**Endpoint:** `GET /api/workers`

**Response:**
```json
{
  "workers": [
    {
      "id": "worker-1-12345",
      "hostname": "worker-node-1",
      "types": ["email.send"],
      "status": "active",
      "last_heartbeat": "2024-01-15T10:30:00.000Z"
    }
  ]
}
```

---

## Worker API

Workers use these internal endpoints for communication.

### Worker Heartbeat

**Endpoint:** `POST /workers/heartbeat`

**Request Body:**
```json
{
  "worker_id": "worker-1-12345",
  "types": ["email.send", "image.process"],
  "hostname": "worker-node-1",
  "pid": 12345,
  "status": "active"
}
```

### Task Completion

**Endpoint:** `POST /tasks/:id/complete`

**Request Body (Success):**
```json
{
  "success": true,
  "output": {"sent": true},
  "duration_ms": 1500,
  "worker_id": "worker-1-12345"
}
```

**Request Body (Failure):**
```json
{
  "success": false,
  "error": "Connection timeout",
  "duration_ms": 5000,
  "worker_id": "worker-1-12345"
}
```

---

## Error Handling

All errors follow this format:

```json
{
  "error": "Human-readable error message",
  "code": "ERROR_CODE",
  "details": {}
}
```

### Common Error Codes

| Code | HTTP Status | Description |
|------|-------------|-------------|
| `TASK_NOT_FOUND` | 404 | Task doesn't exist |
| `INVALID_STATUS` | 400 | Invalid status transition |
| `QUEUE_PAUSED` | 409 | Queue is paused |
| `WORKER_NOT_FOUND` | 404 | Worker doesn't exist |
| `RATE_LIMITED` | 429 | Too many requests |

---

## Rate Limiting

API endpoints are rate-limited:

- Task creation: 100 requests/minute per IP
- Admin operations: 10 requests/minute per IP
- Health checks: No limit

Rate limit headers:
```
X-RateLimit-Limit: 100
X-RateLimit-Remaining: 95
X-RateLimit-Reset: 1642249200
```

---

## Pagination

List endpoints support pagination:

```
GET /tasks?limit=20&offset=40
```

Response includes pagination metadata:
```json
{
  "data": [...],
  "pagination": {
    "limit": 20,
    "offset": 40,
    "total": 1000,
    "hasMore": true
  }
}
```

Note: Current implementation returns arrays directly. Future versions will include pagination metadata.

---

## SDK Examples

### JavaScript/TypeScript

```typescript
// Create task
const task = await fetch('http://localhost:3002/tasks', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    type: 'email.send',
    payload: { to: 'user@example.com', subject: 'Hello' }
  })
}).then(r => r.json());

// Get task status
const status = await fetch(`http://localhost:3002/tasks/${task.id}`)
  .then(r => r.json());
```

### Python

```python
import requests

# Create task
response = requests.post('http://localhost:3002/tasks', json={
    'type': 'email.send',
    'payload': {'to': 'user@example.com', 'subject': 'Hello'}
})
task = response.json()

# Get task status
status = requests.get(f'http://localhost:3002/tasks/{task["id"]}').json()
```

### cURL

```bash
# Create task
curl -X POST http://localhost:3002/tasks \
  -H "Content-Type: application/json" \
  -d '{
    "type": "email.send",
    "payload": {"to": "user@example.com", "subject": "Hello"}
  }'

# Get task
curl http://localhost:3002/tasks/{task-id}
```
