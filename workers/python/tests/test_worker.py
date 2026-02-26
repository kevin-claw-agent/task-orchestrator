"""
Unit tests for Python Worker runtime
"""

import pytest
import asyncio
import json
import os
from datetime import datetime
from unittest.mock import Mock, patch, AsyncMock, MagicMock

import sys
sys.path.insert(0, 'src')

from task_orchestrator.worker import Worker, Task, TaskResult, register_handler, _handlers


class TestWorkerInitialization:
    """Tests for Worker initialization"""
    
    def test_default_initialization(self):
        with patch.dict(os.environ, {}, clear=True):
            worker = Worker()
            
            assert worker.api_url == "http://localhost:3002"
            assert worker.redis_url == "redis://localhost:6379"
            assert worker.types == []
            assert worker.running is False
    
    def test_custom_initialization(self):
        env = {
            "TASK_API_URL": "http://api.example.com",
            "REDIS_URL": "redis://redis.example.com:6379",
            "WORKER_TYPES": "email.send,image.process",
            "WORKER_NAME": "custom-worker"
        }
        
        with patch.dict(os.environ, env, clear=True):
            worker = Worker()
            
            assert worker.api_url == "http://api.example.com"
            assert worker.redis_url == "redis://redis.example.com:6379"
            assert worker.types == ["email.send", "image.process"]
            assert "custom-worker" in worker.worker_id
    
    def test_worker_id_format(self):
        worker = Worker()
        
        # Should contain worker name and PID
        assert "worker" in worker.worker_id
        assert str(os.getpid()) in worker.worker_id


class TestTaskParsing:
    """Tests for task parsing"""
    
    def test_parse_valid_task(self):
        worker = Worker()
        
        task_data = json.dumps({
            "id": "task-123",
            "type": "test.task",
            "payload": {"key": "value"},
            "priority": 3,
            "max_retries": 5,
            "timeout_seconds": 600,
            "idempotency_key": "unique-key"
        })
        
        task = worker._parse_task(task_data)
        
        assert task.id == "task-123"
        assert task.type == "test.task"
        assert task.payload == {"key": "value"}
        assert task.priority == 3
        assert task.max_retries == 5
        assert task.timeout_seconds == 600
        assert task.idempotency_key == "unique-key"
    
    def test_parse_task_with_defaults(self):
        worker = Worker()
        
        task_data = json.dumps({
            "id": "task-456",
            "type": "simple.task",
            "payload": {}
        })
        
        task = worker._parse_task(task_data)
        
        assert task.priority == 5  # Default
        assert task.max_retries == 3  # Default
        assert task.timeout_seconds == 300  # Default
        assert task.idempotency_key is None  # Default
    
    def test_parse_invalid_json(self):
        worker = Worker()
        
        with pytest.raises(json.JSONDecodeError):
            worker._parse_task("invalid json")
    
    def test_parse_missing_required_fields(self):
        worker = Worker()
        
        # Missing 'id'
        task_data = json.dumps({
            "type": "test.task",
            "payload": {}
        })
        
        with pytest.raises(KeyError):
            worker._parse_task(task_data)


class TestHeartbeat:
    """Tests for heartbeat functionality"""
    
    @pytest.mark.asyncio
    async def test_send_heartbeat(self):
        worker = Worker()
        worker.session = AsyncMock()
        
        mock_response = AsyncMock()
        mock_response.status = 200
        worker.session.post.return_value.__aenter__ = AsyncMock(return_value=mock_response)
        worker.session.post.return_value.__aexit__ = AsyncMock(return_value=None)
        
        await worker._send_heartbeat()
        
        worker.session.post.assert_called_once()
        call_args = worker.session.post.call_args
        assert call_args[0][0] == "http://localhost:3002/workers/heartbeat"
        assert "worker_id" in call_args[1]["json"]
        assert "types" in call_args[1]["json"]
    
    @pytest.mark.asyncio
    async def test_heartbeat_failure(self):
        worker = Worker()
        worker.session = AsyncMock()
        
        mock_response = AsyncMock()
        mock_response.status = 500
        worker.session.post.return_value.__aenter__ = AsyncMock(return_value=mock_response)
        worker.session.post.return_value.__aexit__ = AsyncMock(return_value=None)
        
        # Should not raise exception
        await worker._send_heartbeat()
    
    @pytest.mark.asyncio
    async def test_heartbeat_network_error(self):
        worker = Worker()
        worker.session = AsyncMock()
        worker.session.post.side_effect = Exception("Connection failed")
        
        # Should not raise exception
        await worker._send_heartbeat()
    
    @pytest.mark.asyncio
    async def test_heartbeat_loop(self):
        worker = Worker()
        worker.session = AsyncMock()
        worker.running = True
        
        mock_response = AsyncMock()
        mock_response.status = 200
        worker.session.post.return_value.__aenter__ = AsyncMock(return_value=mock_response)
        worker.session.post.return_value.__aexit__ = AsyncMock(return_value=None)
        
        # Run heartbeat loop for a short time
        heartbeat_task = asyncio.create_task(worker._heartbeat_loop()))
        await asyncio.sleep(0.1)
        worker.running = False
        worker._shutdown_event.set()
        
        try:
            await asyncio.wait_for(heartbeat_task, timeout=1.0)
        except asyncio.CancelledError:
            pass
        
        # Heartbeat should have been called at least once
        assert worker.session.post.called


class TestTaskProcessing:
    """Tests for task processing"""
    
    def setup_method(self):
        _handlers.clear()
    
    @pytest.mark.asyncio
    async def test_process_task_success(self):
        @register_handler("test.success")
        async def success_handler(payload):
            return {"result": "success"}
        
        worker = Worker()
        worker.session = AsyncMock()
        
        mock_response = AsyncMock()
        mock_response.status = 200
        worker.session.post.return_value.__aenter__ = AsyncMock(return_value=mock_response)
        worker.session.post.return_value.__aexit__ = AsyncMock(return_value=None)
        
        task = Task(
            id="task-123",
            type="test.success",
            payload={"data": "test"}
        )
        
        await worker._process_task(task)
        
        # Should report success
        call_args = worker.session.post.call_args
        assert call_args[0][0].endswith("/complete")
        assert call_args[1]["json"]["success"] is True
        assert call_args[1]["json"]["output"] == {"result": "success"}
    
    @pytest.mark.asyncio
    async def test_process_task_failure(self):
        @register_handler("test.failure")
        async def failure_handler(payload):
            raise ValueError("Task failed")
        
        worker = Worker()
        worker.session = AsyncMock()
        
        mock_response = AsyncMock()
        mock_response.status = 200
        worker.session.post.return_value.__aenter__ = AsyncMock(return_value=mock_response)
        worker.session.post.return_value.__aexit__ = AsyncMock(return_value=None)
        
        task = Task(
            id="task-456",
            type="test.failure",
            payload={}
        )
        
        await worker._process_task(task)
        
        # Should report failure
        call_args = worker.session.post.call_args
        assert call_args[1]["json"]["success"] is False
        assert "Task failed" in call_args[1]["json"]["error"]
    
    @pytest.mark.asyncio
    async def test_process_task_timeout(self):
        @register_handler("test.timeout")
        async def timeout_handler(payload):
            await asyncio.sleep(10)  # Will timeout
            return {"completed": True}
        
        worker = Worker()
        worker.session = AsyncMock()
        
        mock_response = AsyncMock()
        mock_response.status = 200
        worker.session.post.return_value.__aenter__ = AsyncMock(return_value=mock_response)
        worker.session.post.return_value.__aexit__ = AsyncMock(return_value=None)
        
        task = Task(
            id="task-789",
            type="test.timeout",
            payload={},
            timeout_seconds=0.1  # Short timeout
        )
        
        await worker._process_task(task)
        
        # Should report timeout error
        call_args = worker.session.post.call_args
        assert call_args[1]["json"]["success"] is False
        assert "timeout" in call_args[1]["json"]["error"].lower()
    
    @pytest.mark.asyncio
    async def test_process_missing_handler(self):
        worker = Worker()
        worker.session = AsyncMock()
        
        mock_response = AsyncMock()
        mock_response.status = 200
        worker.session.post.return_value.__aenter__ = AsyncMock(return_value=mock_response)
        worker.session.post.return_value.__aexit__ = AsyncMock(return_value=None)
        
        task = Task(
            id="task-000",
            type="nonexistent.handler",
            payload={}
        )
        
        await worker._process_task(task)
        
        # Should report no handler error
        call_args = worker.session.post.call_args
        assert call_args[1]["json"]["success"] is False
        assert "No handler" in call_args[1]["json"]["error"]
    
    @pytest.mark.asyncio
    async def test_process_sync_handler(self):
        @register_handler("test.sync")
        def sync_handler(payload):
            return {"sync": True, "data": payload}
        
        worker = Worker()
        worker.session = AsyncMock()
        
        mock_response = AsyncMock()
        mock_response.status = 200
        worker.session.post.return_value.__aenter__ = AsyncMock(return_value=mock_response)
        worker.session.post.return_value.__aexit__ = AsyncMock(return_value=None)
        
        task = Task(
            id="task-sync",
            type="test.sync",
            payload={"key": "value"}
        )
        
        await worker._process_task(task)
        
        call_args = worker.session.post.call_args
        assert call_args[1]["json"]["success"] is True
        assert call_args[1]["json"]["output"]["sync"] is True


class TestReportResult:
    """Tests for result reporting"""
    
    @pytest.mark.asyncio
    async def test_report_success(self):
        worker = Worker()
        worker.session = AsyncMock()
        
        mock_response = AsyncMock()
        mock_response.status = 200
        worker.session.post.return_value.__aenter__ = AsyncMock(return_value=mock_response)
        worker.session.post.return_value.__aexit__ = AsyncMock(return_value=None)
        
        result = TaskResult(
            task_id="task-123",
            success=True,
            output={"data": "result"},
            duration_ms=1500
        )
        
        await worker._report_result(result)
        
        call_args = worker.session.post.call_args
        assert "task-123" in call_args[0][0]
        assert call_args[1]["json"]["success"] is True
        assert call_args[1]["json"]["output"] == {"data": "result"}
        assert call_args[1]["json"]["duration_ms"] == 1500
    
    @pytest.mark.asyncio
    async def test_report_failure(self):
        worker = Worker()
        worker.session = AsyncMock()
        
        mock_response = AsyncMock()
        mock_response.status = 200
        worker.session.post.return_value.__aenter__ = AsyncMock(return_value=mock_response)
        worker.session.post.return_value.__aexit__ = AsyncMock(return_value=None)
        
        result = TaskResult(
            task_id="task-456",
            success=False,
            error="Something went wrong"
        )
        
        await worker._report_result(result)
        
        call_args = worker.session.post.call_args
        assert call_args[1]["json"]["success"] is False
        assert call_args[1]["json"]["error"] == "Something went wrong"
    
    @pytest.mark.asyncio
    async def test_report_network_error(self):
        worker = Worker()
        worker.session = AsyncMock()
        worker.session.post.side_effect = Exception("Network error")
        
        result = TaskResult(
            task_id="task-789",
            success=True
        )
        
        # Should not raise exception
        await worker._report_result(result)


class TestSignalHandling:
    """Tests for signal handling"""
    
    def test_signal_handler(self):
        worker = Worker()
        
        assert worker.running is False
        
        worker._signal_handler()
        
        assert worker.running is False
        assert worker._shutdown_event.is_set() is True


class TestProcessLoop:
    """Tests for main processing loop"""
    
    @pytest.mark.asyncio
    async def test_process_loop_exit_when_not_running(self):
        worker = Worker()
        worker.running = False
        worker.redis = AsyncMock()
        
        # Should exit immediately when not running
        await worker._process_loop()
        
        assert not worker.redis.brpop.called
    
    @pytest.mark.asyncio
    async def test_process_loop_handles_task(self):
        _handlers.clear()
        
        @register_handler("loop.test")
        async def loop_handler(payload):
            return {"handled": True}
        
        worker = Worker()
        worker.running = True
        
        # Mock Redis to return one task then exit
        call_count = 0
        async def mock_brpop(*args, **kwargs):
            nonlocal call_count
            call_count += 1
            if call_count == 1:
                return ("queue:tasks", json.dumps({
                    "id": "task-loop",
                    "type": "loop.test",
                    "payload": {}
                }))
            else:
                worker.running = False
                raise asyncio.CancelledError()
        
        worker.redis = AsyncMock()
        worker.redis.brpop = mock_brpop
        worker.session = AsyncMock()
        
        mock_response = AsyncMock()
        mock_response.status = 200
        worker.session.post.return_value.__aenter__ = AsyncMock(return_value=mock_response)
        worker.session.post.return_value.__aexit__ = AsyncMock(return_value=None)
        
        try:
            await worker._process_loop()
        except asyncio.CancelledError:
            pass
        
        # Should have processed at least one task
        assert call_count >= 1


class TestWorkerIntegration:
    """Integration-style tests for Worker"""
    
    @pytest.mark.asyncio
    async def test_worker_lifecycle(self):
        _handlers.clear()
        
        @register_handler("lifecycle.test")
        async def lifecycle_handler(payload):
            return {"stage": payload.get("stage")}
        
        worker = Worker()
        
        # Test that worker can be created with handlers
        assert "lifecycle.test" in _handlers
        assert worker.worker_id is not None
    
    def test_environment_variables(self):
        """Test that environment variables are properly read"""
        test_env = {
            "TASK_API_URL": "http://test-api:3000",
            "REDIS_URL": "redis://test-redis:6379/1",
            "WORKER_NAME": "test-worker",
            "WORKER_TYPES": "type1,type2,type3"
        }
        
        with patch.dict(os.environ, test_env, clear=True):
            worker = Worker()
            
            assert worker.api_url == "http://test-api:3000"
            assert worker.redis_url == "redis://test-redis:6379/1"
            assert worker.types == ["type1", "type2", "type3"]
            assert "test-worker" in worker.worker_id


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
