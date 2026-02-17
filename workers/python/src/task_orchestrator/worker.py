"""
Task Orchestrator Python Worker Runtime
"""

import os
import json
import asyncio
import signal
import sys
from typing import Dict, Any, Callable, Optional
from dataclasses import dataclass
from datetime import datetime
import logging

import redis.asyncio as aioredis
import aiohttp
from dotenv import load_dotenv

load_dotenv()

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


@dataclass
class Task:
    id: str
    type: str
    payload: Any
    priority: int = 5
    max_retries: int = 3
    timeout_seconds: int = 300
    idempotency_key: Optional[str] = None


@dataclass
class TaskResult:
    task_id: str
    success: bool
    output: Any = None
    error: Optional[str] = None
    duration_ms: int = 0


# Global handler registry
_handlers: Dict[str, Callable] = {}


def register_handler(task_type: str):
    """Decorator to register a task handler"""
    def decorator(func: Callable):
        _handlers[task_type] = func
        logger.info(f"Registered handler for: {task_type}")
        return func
    return decorator


class TaskHandler:
    """Base class for task handlers"""
    
    async def execute(self, task: Task) -> TaskResult:
        raise NotImplementedError


class Worker:
    """Python Worker Runtime"""
    
    def __init__(self):
        self.worker_id = f"{os.getenv('WORKER_NAME', 'python-worker')}-{os.getpid()}"
        self.api_url = os.getenv('TASK_API_URL', 'http://localhost:3002')
        self.redis_url = os.getenv('REDIS_URL', 'redis://localhost:6379')
        self.types = os.getenv('WORKER_TYPES', '').split(',') if os.getenv('WORKER_TYPES') else list(_handlers.keys())
        self.running = False
        self.redis = None
        self.session = None
        self._shutdown_event = asyncio.Event()
        
    async def start(self):
        """Start the worker"""
        logger.info(f"Starting Python Worker: {self.worker_id}")
        logger.info(f"Handlers: {list(_handlers.keys())}")
        
        self.redis = aioredis.from_url(self.redis_url, decode_responses=True)
        self.session = aiohttp.ClientSession()
        self.running = True
        
        # Setup signal handlers
        for sig in (signal.SIGTERM, signal.SIGINT):
            asyncio.get_event_loop().add_signal_handler(sig, self._signal_handler)
        
        # Start heartbeat
        heartbeat_task = asyncio.create_task(self._heartbeat_loop())
        
        # Start processing
        try:
            await self._process_loop()
        finally:
            heartbeat_task.cancel()
            await self.session.close()
            await self.redis.close()
            logger.info("Worker stopped")
    
    def _signal_handler(self):
        """Handle shutdown signals"""
        logger.info("Shutdown signal received")
        self.running = False
        self._shutdown_event.set()
    
    async def _heartbeat_loop(self):
        """Send periodic heartbeats"""
        while self.running:
            try:
                await self._send_heartbeat()
            except Exception as e:
                logger.error(f"Heartbeat error: {e}")
            await asyncio.wait_for(self._shutdown_event.wait(), timeout=30)
            self._shutdown_event.clear()
    
    async def _send_heartbeat(self):
        """Send heartbeat to API"""
        try:
            async with self.session.post(
                f"{self.api_url}/workers/heartbeat",
                json={
                    "worker_id": self.worker_id,
                    "types": self.types,
                    "hostname": os.uname().nodename,
                    "pid": os.getpid(),
                    "status": "active"
                }
            ) as resp:
                if resp.status != 200:
                    logger.warning(f"Heartbeat failed: {resp.status}")
        except Exception as e:
            logger.error(f"Failed to send heartbeat: {e}")
    
    async def _process_loop(self):
        """Main processing loop using Redis streams"""
        while self.running:
            try:
                # Try to get task from Redis queue
                result = await self.redis.brpop("queue:tasks", timeout=5)
                if result:
                    _, task_data = result
                    task = self._parse_task(task_data)
                    await self._process_task(task)
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error(f"Processing error: {e}")
                await asyncio.sleep(1)
    
    def _parse_task(self, data: str) -> Task:
        """Parse task from JSON"""
        obj = json.loads(data)
        return Task(
            id=obj["id"],
            type=obj["type"],
            payload=obj.get("payload"),
            priority=obj.get("priority", 5),
            max_retries=obj.get("max_retries", 3),
            timeout_seconds=obj.get("timeout_seconds", 300),
            idempotency_key=obj.get("idempotency_key")
        )
    
    async def _process_task(self, task: Task):
        """Process a single task"""
        logger.info(f"Processing task {task.id} (type: {task.type})")
        
        start_time = datetime.now()
        handler = _handlers.get(task.type)
        
        if not handler:
            logger.error(f"No handler for task type: {task.type}")
            await self._report_result(TaskResult(
                task_id=task.id,
                success=False,
                error=f"No handler for task type: {task.type}"
            ))
            return
        
        try:
            # Execute with timeout
            result = await asyncio.wait_for(
                handler(task.payload) if asyncio.iscoroutinefunction(handler) 
                else asyncio.to_thread(handler, task.payload),
                timeout=task.timeout_seconds
            )
            
            duration = int((datetime.now() - start_time).total_seconds() * 1000)
            
            await self._report_result(TaskResult(
                task_id=task.id,
                success=True,
                output=result,
                duration_ms=duration
            ))
            logger.info(f"Task {task.id} completed in {duration}ms")
            
        except asyncio.TimeoutError:
            await self._report_result(TaskResult(
                task_id=task.id,
                success=False,
                error=f"Task timeout after {task.timeout_seconds}s"
            ))
        except Exception as e:
            logger.exception(f"Task {task.id} failed")
            await self._report_result(TaskResult(
                task_id=task.id,
                success=False,
                error=str(e)
            ))
    
    async def _report_result(self, result: TaskResult):
        """Report task result to API"""
        try:
            async with self.session.post(
                f"{self.api_url}/tasks/{result.task_id}/complete",
                json={
                    "success": result.success,
                    "output": result.output,
                    "error": result.error,
                    "duration_ms": result.duration_ms,
                    "worker_id": self.worker_id
                }
            ) as resp:
                if resp.status != 200:
                    logger.error(f"Failed to report result: {resp.status}")
        except Exception as e:
            logger.error(f"Failed to report result: {e}")


async def main():
    """Main entry point"""
    worker = Worker()
    await worker.start()


if __name__ == "__main__":
    asyncio.run(main())
