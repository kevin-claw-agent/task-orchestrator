# Python Worker Runner

Python task handler runtime for distributed task orchestrator.

## Usage

```python
from task_orchestrator import TaskHandler, register_handler

@register_handler("image.process")
async def process_image(payload):
    # Your task logic here
    return {"result": "success"}

# Run with: python -m task_orchestrator.worker
```

## Configuration

Environment variables:
- `TASK_API_URL` - API endpoint (default: http://localhost:3002)
- `WORKER_NAME` - Worker identifier
- `WORKER_TYPES` - Comma-separated task types to handle
