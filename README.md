# Distributed Task Orchestrator

通用分布式任务调度框架

## 架构

```
Client → Task API → BullMQ → Worker Runtime → Result
            ↓
      PostgreSQL (State + Idempotency)
            ↓
      Worker Registry
```

## 核心模块
1. Task API: 任务创建与查询
2. Queue Layer: 优先级 + 重试策略
3. Worker Runtime: Node.js / Python 执行环境
4. Idempotency: 防重复执行

## 数据模型
- tasks: 任务定义
- task_runs: 执行记录
- workers: 工作节点注册
- idempotency_keys: 幂等性控制
