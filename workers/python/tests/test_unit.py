import pytest
import asyncio
import json
from unittest.mock import Mock, patch, AsyncMock, MagicMock
from datetime import datetime
from typing import Any, Dict

# Import the task_orchestrator module
import sys
sys.path.insert(0, '/home/node/.openclaw/workspace/projects/task-orchestrator/workers/python/src')

from task_orchestrator import TaskOrchestrator, register_handler
from task_orchestrator.worker import Worker, WorkerConfig
from task_orchestrator.task import Task, TaskStatus


class TestTask:
    """Test cases for Task model"""
    
    def test_task_creation(self):
        """Test basic task creation"""
        task = Task(
            id="test-123",
            type="test.task",
            payload={"key": "value"},
            status=TaskStatus.PENDING
        )
        
        assert task.id == "test-123"
        assert task.type == "test.task"
        assert task.payload == {"key": "value"}
        assert task.status == TaskStatus.PENDING
    
    def test_task_from_dict(self):
        """Test creating task from dictionary"""
        data = {
            "id": "test-456",
            "type": "email.send",
            "payload": {"to": "test@example.com"},
            "status": "processing",
            "priority": 5,
            "created_at": datetime.now().isoformat()
        }
        
        task = Task.from_dict(data)
        
        assert task.id == "test-456"
        assert task.type == "email.send"
        assert task.priority == 5
    
    def test_task_to_dict(self):
        """Test converting task to dictionary"""
        task = Task(
            id="test-789",
            type="test.task",
            payload={"data": "test"},
            status=TaskStatus.COMPLETED
        )
        
        data = task.to_dict()
        
        assert data["id"] == "test-789"
        assert data["type"] == "test.task"
        assert data["status"] == "completed"


class TestWorkerConfig:
    """Test cases for Worker configuration"""
    
    def test_default_config(self):
        """Test default worker configuration"""
        config = WorkerConfig()
        
        assert config.concurrency == 5
        assert config.poll_interval == 1.0
        assert config.max_retries == 3
        assert config.retry_delay == 1.0
    
    def test_custom_config(self):
        """Test custom worker configuration"""
        config = WorkerConfig(
            name="custom-worker",
            concurrency=10,
            poll_interval=0.5,
            max_retries=5,
            api_url="http://custom-api:3002"
        )
        
        assert config.name == "custom-worker"
        assert config.concurrency == 10
        assert config.poll_interval == 0.5
        assert config.api_url == "http://custom-api:3002"
    
    def test_config_from_env(self, monkeypatch):
        """Test configuration from environment variables"""
        monkeypatch.setenv("WORKER_NAME", "env-worker")
        monkeypatch.setenv("WORKER_CONCURRENCY", "8")
        monkeypatch.setenv("TASK_API_URL", "http://api:3002")
        
        config = WorkerConfig.from_env()
        
        assert config.name == "env-worker"
        assert config.concurrency == 8
        assert config.api_url == "http://api:3002"


class TestWorker:
    """Test cases for Worker functionality"""
    
    @pytest.fixture
    def mock_redis(self):
        """Create a mock Redis client"""
        redis = Mock()
        redis.brpop = Mock(return_value=None)
        redis.lpush = Mock()
        redis.set = Mock()
        redis.get = Mock(return_value=None)
        redis.delete = Mock()
        redis.rpush = Mock()
        return redis
    
    @pytest.fixture
    def mock_api(self):
        """Create a mock API client"""
        api = Mock()
        api.update_task_status = AsyncMock()
        api.get_task = AsyncMock(return_value={
            "id": "test-task",
            "type": "test.task",
            "payload": {"test": "data"},
            "status": "pending"
        })
        return api
    
    @pytest.fixture
    def worker(self, mock_redis, mock_api):
        """Create a test worker with mocked dependencies"""
        config = WorkerConfig(
            name="test-worker",
            concurrency=2,
            poll_interval=0.1
        )
        
        worker = Worker(config)
        worker.redis = mock_redis
        worker.api = mock_api
        worker.running = False
        
        return worker
    
    @pytest.mark.asyncio
    async def test_worker_initialization(self, worker):
        """Test worker initialization"""
        assert worker.config.name == "test-worker"
        assert worker.config.concurrency == 2
        assert not worker.running
        assert len(worker.handlers) == 0
    
    @pytest.mark.asyncio
    async def test_register_handler(self, worker):
        """Test handler registration"""
        @worker.register_handler("test.task")
        async def handle_test(task):
            return {"result": "success"}
        
        assert "test.task" in worker.handlers
        assert callable(worker.handlers["test.task"])
    
    @pytest.mark.asyncio
    async def test_process_task_success(self, worker):
        """Test successful task processing"""
        # Register a handler
        @worker.register_handler("test.task")
        async def handle_test(task):
            return {"processed": True}
        
        # Create a test task
        task = Task(
            id="test-123",
            type="test.task",
            payload={"data": "test"},
            status=TaskStatus.PENDING
        )
        
        # Process the task
        result = await worker.process_task(task)
        
        assert result == {"processed": True}
        worker.api.update_task_status.assert_called_once()
        call_args = worker.api.update_task_status.call_args
        assert call_args[0][0] == "test-123"
        assert call_args[0][1] == "completed"
    
    @pytest.mark.asyncio
    async def test_process_task_failure(self, worker):
        """Test task processing failure"""
        # Register a handler that fails
        @worker.register_handler("failing.task")
        async def handle_failing(task):
            raise ValueError("Task failed")
        
        task = Task(
            id="test-456",
            type="failing.task",
            payload={},
            status=TaskStatus.PENDING
        )
        
        # Process should handle the exception
        result = await worker.process_task(task)
        
        # Should mark as failed
        worker.api.update_task_status.assert_called_once()
        call_args = worker.api.update_task_status.call_args
        assert call_args[0][0] == "test-456"
        assert call_args[0][1] == "failed"
    
    @pytest.mark.asyncio
    async def test_process_task_no_handler(self, worker):
        """Test processing task with no registered handler"""
        task = Task(
            id="test-789",
            type="unknown.task",
            payload={},
            status=TaskStatus.PENDING
        )
        
        result = await worker.process_task(task)
        
        assert result is None
        # Should still mark as failed
        worker.api.update_task_status.assert_called_once()
    
    @pytest.mark.asyncio
    async def test_heartbeat(self, worker):
        """Test worker heartbeat"""
        worker.running = True
        
        # Simulate a few heartbeats
        heartbeat_task = asyncio.create_task(worker._heartbeat_loop())
        await asyncio.sleep(0.3)
        worker.running = False
        await asyncio.sleep(0.1)
        
        # Cancel the heartbeat task
        heartbeat_task.cancel()
        try:
            await heartbeat_task
        except asyncio.CancelledError:
            pass
        
        # Should have published at least one heartbeat
        assert worker.redis.set.called
    
    def test_serialize_result(self, worker):
        """Test result serialization"""
        # Test basic serialization
        result = {"key": "value", "number": 42}
        serialized = worker._serialize_result(result)
        
        assert json.loads(serialized) == result
        
        # Test datetime serialization
        result_with_datetime = {"time": datetime.now()}
        # Should handle datetime gracefully or raise appropriate error
        try:
            serialized = worker._serialize_result(result_with_datetime)
            # If it succeeds, result should be valid JSON
            json.loads(serialized)
        except (TypeError, ValueError):
            pass  # Also acceptable


class TestTaskOrchestrator:
    """Test cases for TaskOrchestrator client"""
    
    @pytest.fixture
    def orchestrator(self):
        """Create a test orchestrator"""
        return TaskOrchestrator(api_url="http://test-api:3002")
    
    @pytest.mark.asyncio
    async def test_create_task(self, orchestrator):
        """Test creating a task"""
        with patch.object(orchestrator, '_request') as mock_request:
            mock_request.return_value = {
                "id": "new-task",
                "type": "test.task",
                "status": "pending"
            }
            
            result = await orchestrator.create_task(
                task_type="test.task",
                payload={"data": "test"},
                priority=5
            )
            
            assert result["id"] == "new-task"
            mock_request.assert_called_once()
    
    @pytest.mark.asyncio
    async def test_get_task(self, orchestrator):
        """Test getting a task by ID"""
        with patch.object(orchestrator, '_request') as mock_request:
            mock_request.return_value = {
                "id": "task-123",
                "type": "test.task",
                "status": "completed"
            }
            
            result = await orchestrator.get_task("task-123")
            
            assert result["id"] == "task-123"
            assert result["status"] == "completed"
    
    @pytest.mark.asyncio
    async def test_cancel_task(self, orchestrator):
        """Test canceling a task"""
        with patch.object(orchestrator, '_request') as mock_request:
            mock_request.return_value = {"success": True}
            
            result = await orchestrator.cancel_task("task-456")
            
            assert result["success"] is True


class TestWorkerIntegration:
    """Integration-style tests for worker"""
    
    @pytest.mark.asyncio
    async def test_worker_lifecycle(self):
        """Test full worker lifecycle"""
        config = WorkerConfig(
            name="lifecycle-test",
            concurrency=1,
            poll_interval=0.1
        )
        
        worker = Worker(config)
        
        # Mock Redis
        worker.redis = Mock()
        worker.redis.brpop = AsyncMock(return_value=None)
        worker.redis.set = AsyncMock()
        worker.redis.delete = AsyncMock()
        
        # Mock API
        worker.api = Mock()
        worker.api.update_task_status = AsyncMock()
        worker.api.get_task = AsyncMock(return_value=None)
        
        # Register handler
        processed_tasks = []
        
        @worker.register_handler("lifecycle.task")
        async def handle_lifecycle(task):
            processed_tasks.append(task.id)
            return {"processed": True}
        
        # Simulate receiving a task
        task_data = json.dumps({
            "id": "lifecycle-1",
            "type": "lifecycle.task",
            "payload": {"test": True}
        })
        
        # Start worker briefly
        worker.running = True
        
        # Simulate task processing
        task = Task(
            id="lifecycle-1",
            type="lifecycle.task",
            payload={"test": True},
            status=TaskStatus.PENDING
        )
        
        await worker.process_task(task)
        
        assert len(processed_tasks) == 1
        assert processed_tasks[0] == "lifecycle-1"
        
        # Stop worker
        worker.running = False


class TestErrorHandling:
    """Test error handling scenarios"""
    
    @pytest.mark.asyncio
    async def test_retry_logic(self):
        """Test task retry logic"""
        config = WorkerConfig(max_retries=3, retry_delay=0.1)
        worker = Worker(config)
        
        # Track call count
        call_count = 0
        
        @worker.register_handler("retry.task")
        async def handle_retry(task):
            nonlocal call_count
            call_count += 1
            if call_count < 3:
                raise Exception("Temporary failure")
            return {"success": True}
        
        # This test verifies the handler logic, actual retry would be managed by the queue
        task = Task(id="retry-test", type="retry.task", payload={})
        
        # First attempt should fail
        with pytest.raises(Exception):
            await handle_retry(task)
        
        assert call_count == 1
    
    @pytest.mark.asyncio
    async def test_invalid_payload_handling(self):
        """Test handling of invalid task payloads"""
        config = WorkerConfig()
        worker = Worker(config)
        worker.api = Mock()
        worker.api.update_task_status = AsyncMock()
        
        @worker.register_handler("payload.task")
        async def handle_payload(task):
            # Expect specific payload structure
            required_field = task.payload["required"]
            return {"received": required_field}
        
        # Task with missing required field
        task = Task(
            id="payload-test",
            type="payload.task",
            payload={"wrong_field": "value"},
            status=TaskStatus.PENDING
        )
        
        result = await worker.process_task(task)
        
        # Should have marked as failed
        worker.api.update_task_status.assert_called()
        call_args = worker.api.update_task_status.call_args
        assert call_args[0][1] == "failed"


# Run tests with pytest
if __name__ == "__main__":
    pytest.main([__file__, "-v"])
