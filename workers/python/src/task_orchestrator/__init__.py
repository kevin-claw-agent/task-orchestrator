"""
Task Orchestrator Python Client and Utilities
"""

import json
import asyncio
from typing import Any, Optional
from dataclasses import dataclass
import aiohttp


@dataclass
class CreateTaskRequest:
    type: str
    payload: Any
    priority: int = 5
    max_retries: int = 3
    timeout_seconds: int = 300
    idempotency_key: Optional[str] = None
    scheduled_at: Optional[str] = None


class TaskClient:
    """Client for Task Orchestrator API"""
    
    def __init__(self, base_url: str = "http://localhost:3002"):
        self.base_url = base_url
        self.session: Optional[aiohttp.ClientSession] = None
    
    async def __aenter__(self):
        self.session = aiohttp.ClientSession()
        return self
    
    async def __aexit__(self, *args):
        if self.session:
            await self.session.close()
    
    async def create_task(self, request: CreateTaskRequest) -> dict:
        """Create a new task"""
        if not self.session:
            raise RuntimeError("Client not connected. Use async with context.")
        
        payload = {
            "type": request.type,
            "payload": request.payload,
            "priority": request.priority,
            "maxRetries": request.max_retries,
            "timeoutSeconds": request.timeout_seconds,
        }
        if request.idempotency_key:
            payload["idempotencyKey"] = request.idempotency_key
        if request.scheduled_at:
            payload["scheduledAt"] = request.scheduled_at
        
        async with self.session.post(
            f"{self.base_url}/tasks",
            json=payload
        ) as resp:
            resp.raise_for_status()
            return await resp.json()
    
    async def get_task(self, task_id: str) -> dict:
        """Get task by ID"""
        if not self.session:
            raise RuntimeError("Client not connected")
        
        async with self.session.get(f"{self.base_url}/tasks/{task_id}") as resp:
            resp.raise_for_status()
            return await resp.json()
    
    async def list_tasks(self, status: Optional[str] = None, task_type: Optional[str] = None) -> list:
        """List tasks"""
        if not self.session:
            raise RuntimeError("Client not connected")
        
        params = {}
        if status:
            params["status"] = status
        if task_type:
            params["type"] = task_type
        
        async with self.session.get(f"{self.base_url}/tasks", params=params) as resp:
            resp.raise_for_status()
            data = await resp.json()
            return data.get("tasks", [])
    
    async def cancel_task(self, task_id: str) -> bool:
        """Cancel a task"""
        if not self.session:
            raise RuntimeError("Client not connected")
        
        async with self.session.post(f"{self.base_url}/tasks/{task_id}/cancel") as resp:
            return resp.status == 200


def register_handler(task_type: str):
    """Decorator to register a task handler - re-export from worker module"""
    from .worker import register_handler as _register
    return _register(task_type)


__all__ = [
    'TaskClient',
    'CreateTaskRequest',
    'register_handler',
    'Worker'
]
