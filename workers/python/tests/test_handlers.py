"""
Unit tests for Python Worker task handlers
"""

import pytest
import asyncio
from unittest.mock import Mock, patch, AsyncMock
from datetime import datetime

import sys
sys.path.insert(0, 'src')

from task_orchestrator.worker import Task, TaskResult, register_handler, _handlers, Worker


class TestTask:
    """Tests for Task dataclass"""
    
    def test_task_creation(self):
        task = Task(
            id="task-123",
            type="test.task",
            payload={"key": "value"},
            priority=5,
            max_retries=3,
            timeout_seconds=300,
            idempotency_key="unique-key"
        )
        
        assert task.id == "task-123"
        assert task.type == "test.task"
        assert task.payload == {"key": "value"}
        assert task.priority == 5
        assert task.max_retries == 3
        assert task.timeout_seconds == 300
        assert task.idempotency_key == "unique-key"
    
    def test_task_defaults(self):
        task = Task(
            id="task-123",
            type="test.task",
            payload={}
        )
        
        assert task.priority == 5
        assert task.max_retries == 3
        assert task.timeout_seconds == 300
        assert task.idempotency_key is None


class TestTaskResult:
    """Tests for TaskResult dataclass"""
    
    def test_success_result(self):
        result = TaskResult(
            task_id="task-123",
            success=True,
            output={"data": "result"},
            duration_ms=1500
        )
        
        assert result.task_id == "task-123"
        assert result.success is True
        assert result.output == {"data": "result"}
        assert result.duration_ms == 1500
        assert result.error is None
    
    def test_failure_result(self):
        result = TaskResult(
            task_id="task-123",
            success=False,
            error="Something went wrong",
            duration_ms=500
        )
        
        assert result.success is False
        assert result.error == "Something went wrong"
        assert result.output is None


class TestRegisterHandler:
    """Tests for handler registration"""
    
    def setup_method(self):
        # Clear handlers before each test
        _handlers.clear()
    
    def test_register_async_handler(self):
        @register_handler("test.async")
        async def async_handler(payload):
            return {"async": True}
        
        assert "test.async" in _handlers
        assert asyncio.iscoroutinefunction(_handlers["test.async"])
    
    def test_register_sync_handler(self):
        @register_handler("test.sync")
        def sync_handler(payload):
            return {"sync": True}
        
        assert "test.sync" in _handlers
        assert not asyncio.iscoroutinefunction(_handlers["test.sync"])
    
    def test_register_multiple_handlers(self):
        @register_handler("task.one")
        def handler_one(payload):
            return {"handler": "one"}
        
        @register_handler("task.two")
        def handler_two(payload):
            return {"handler": "two"}
        
        assert len(_handlers) == 2
        assert "task.one" in _handlers
        assert "task.two" in _handlers
    
    def test_override_handler(self):
        @register_handler("test.override")
        def original_handler(payload):
            return {"version": 1}
        
        @register_handler("test.override")
        def new_handler(payload):
            return {"version": 2}
        
        assert len(_handlers) == 1
        result = _handlers["test.override"]({})
        assert result == {"version": 2}
    
    @pytest.mark.asyncio
    async def test_handler_execution(self):
        @register_handler("test.execute")
        async def execute_handler(payload):
            return {"received": payload}
        
        handler = _handlers["test.execute"]
        result = await handler({"key": "value"})
        
        assert result == {"received": {"key": "value"}}


class TestHandlerExamples:
    """Tests for example handler implementations"""
    
    def setup_method(self):
        _handlers.clear()
    
    @pytest.mark.asyncio
    async def test_echo_handler(self):
        @register_handler("echo")
        async def echo_handler(payload):
            return {"echoed": payload, "timestamp": datetime.now().isoformat()}
        
        payload = {"message": "Hello"}
        result = await _handlers["echo"](payload)
        
        assert result["echoed"] == payload
        assert "timestamp" in result
    
    @pytest.mark.asyncio
    async def test_delay_handler(self):
        @register_handler("delay")
        async def delay_handler(payload):
            seconds = payload.get("seconds", 0)
            await asyncio.sleep(seconds)
            return {"delayed": seconds}
        
        start = datetime.now()
        result = await _handlers["delay"]({"seconds": 0.1})
        duration = (datetime.now() - start).total_seconds()
        
        assert result == {"delayed": 0.1}
        assert duration >= 0.1
    
    @pytest.mark.asyncio
    async def test_error_handler(self):
        @register_handler("error.prone")
        async def error_handler(payload):
            if payload.get("fail"):
                raise ValueError("Intentional error")
            return {"success": True}
        
        # Test success case
        result = await _handlers["error.prone"]({"fail": False})
        assert result == {"success": True}
        
        # Test error case
        with pytest.raises(ValueError, match="Intentional error"):
            await _handlers["error.prone"]({"fail": True})
    
    @pytest.mark.asyncio
    async def test_image_process_handler(self):
        @register_handler("image.process")
        async def image_handler(payload):
            image_url = payload.get("image_url")
            if not image_url:
                raise ValueError("image_url is required")
            
            # Simulate processing
            return {
                "processed": True,
                "image_url": image_url,
                "format": "jpg",
                "size": {"width": 1920, "height": 1080}
            }
        
        result = await _handlers["image.process"]({
            "image_url": "https://example.com/image.jpg"
        })
        
        assert result["processed"] is True
        assert result["format"] == "jpg"
    
    @pytest.mark.asyncio
    async def test_webhook_handler(self):
        @register_handler("webhook.call")
        async def webhook_handler(payload):
            url = payload.get("url")
            data = payload.get("data", {})
            
            # Simulate webhook call
            return {
                "called": True,
                "url": url,
                "status_code": 200,
                "response_time_ms": 150
            }
        
        result = await _handlers["webhook.call"]({
            "url": "https://api.example.com/webhook",
            "data": {"event": "user.created"}
        })
        
        assert result["called"] is True
        assert result["status_code"] == 200


class TestHandlerValidation:
    """Tests for handler input validation"""
    
    def setup_method(self):
        _handlers.clear()
    
    @pytest.mark.asyncio
    async def test_handler_missing_required_field(self):
        @register_handler("email.send")
        async def email_handler(payload):
            required_fields = ["to", "subject", "body"]
            missing = [f for f in required_fields if f not in payload]
            if missing:
                raise ValueError(f"Missing required fields: {missing}")
            return {"sent": True}
        
        with pytest.raises(ValueError, match="Missing required fields"):
            await _handlers["email.send"]({"to": "user@example.com"})
    
    @pytest.mark.asyncio
    async def test_handler_invalid_payload_type(self):
        @register_handler("data.process")
        async def data_handler(payload):
            if not isinstance(payload, dict):
                raise TypeError("Payload must be a dictionary")
            return {"processed": True}
        
        with pytest.raises(TypeError, match="Payload must be a dictionary"):
            await _handlers["data.process"]("invalid")
    
    @pytest.mark.asyncio
    async def test_handler_empty_payload(self):
        @register_handler("empty.test")
        async def empty_handler(payload):
            if not payload:
                return {"empty": True}
            return {"data": payload}
        
        result = await _handlers["empty.test"]({})
        assert result == {"empty": True}


class TestHandlerPerformance:
    """Tests for handler performance characteristics"""
    
    def setup_method(self):
        _handlers.clear()
    
    @pytest.mark.asyncio
    async def test_handler_timeout(self):
        @register_handler("slow.task")
        async def slow_handler(payload):
            await asyncio.sleep(10)  # Would timeout in real scenario
            return {"completed": True}
        
        # Simulate timeout with wait_for
        with pytest.raises(asyncio.TimeoutError):
            await asyncio.wait_for(
                _handlers["slow.task"]({}),
                timeout=0.1
            )
    
    @pytest.mark.asyncio
    async def test_handler_quick_execution(self):
        @register_handler("fast.task")
        async def fast_handler(payload):
            return {"instant": True}
        
        start = datetime.now()
        result = await _handlers["fast.task"]({})
        duration = (datetime.now() - start).total_seconds()
        
        assert result == {"instant": True}
        assert duration < 0.01  # Should complete in less than 10ms


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
