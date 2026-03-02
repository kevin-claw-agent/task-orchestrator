# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2024-03-02

### Added
- Initial release of Task Orchestrator
- Multi-language worker support (Node.js and Python)
- Priority queue system with custom scoring
- Delayed job scheduling
- Cron job support with timezone handling
- Dead letter queue for failed tasks
- Idempotency protection for duplicate prevention
- Configurable retry policies (exponential, linear, fixed)
- Real-time dashboard with SSE updates
- Prometheus metrics export
- Admin API for worker and queue management
- Kubernetes deployment manifests
- Docker Compose setup for local development
- GitHub Actions CI/CD workflows
- Comprehensive test suite (unit, integration, stress tests)
- CLI tools for task and worker management

### Features
- **API Server**: RESTful API for task management
- **Worker System**: Pluggable worker runtime supporting multiple languages
- **Dashboard**: Real-time monitoring and management UI
- **Queue Management**: Priority, delayed, and scheduled task queues
- **Observability**: Prometheus metrics, structured logging, health checks

## [Unreleased]

### Planned
- Worker auto-scaling based on queue depth
- Multi-region deployment support
- Webhook notifications for task events
- GraphQL API layer
- Task batching for high-throughput scenarios
