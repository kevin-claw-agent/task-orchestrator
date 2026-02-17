"""
Example Python Task Handlers
"""

import asyncio
from task_orchestrator import register_handler


@register_handler("python.echo")
async def echo_handler(payload):
    """Echo handler - returns the payload back"""
    return {
        "message": payload.get("message", ""),
        "timestamp": payload.get("timestamp"),
        "processed_by": "python"
    }


@register_handler("python.compute")
async def compute_handler(payload):
    """Compute handler - performs calculations"""
    operation = payload.get("operation", "add")
    numbers = payload.get("numbers", [])
    
    if operation == "add":
        result = sum(numbers)
    elif operation == "multiply":
        result = 1
        for n in numbers:
            result *= n
    elif operation == "average":
        result = sum(numbers) / len(numbers) if numbers else 0
    else:
        raise ValueError(f"Unknown operation: {operation}")
    
    return {
        "operation": operation,
        "numbers": numbers,
        "result": result
    }


@register_handler("python.sleep")
async def sleep_handler(payload):
    """Sleep handler - simulates async work"""
    seconds = payload.get("seconds", 1)
    await asyncio.sleep(seconds)
    return {
        "slept_for": seconds,
        "message": f"Slept for {seconds} seconds"
    }


@register_handler("python.data.transform")
async def data_transform_handler(payload):
    """Data transformation handler"""
    data = payload.get("data", [])
    transform = payload.get("transform", "upper")
    
    if transform == "upper":
        result = [str(item).upper() for item in data]
    elif transform == "lower":
        result = [str(item).lower() for item in data]
    elif transform == "reverse":
        result = [str(item)[::-1] for item in data]
    else:
        result = data
    
    return {
        "transform": transform,
        "input_count": len(data),
        "output": result
    }


if __name__ == "__main__":
    # Run the worker
    from task_orchestrator.worker import main
    asyncio.run(main())
