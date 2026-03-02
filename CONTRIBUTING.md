# Contributing to Task Orchestrator

Thank you for your interest in contributing to Task Orchestrator! This document provides guidelines and workflows for contributing.

## Development Workflow

We follow a Git Flow branching strategy:

```
master (production)
  ↑
develop (integration)
  ↑
feature/* (feature development)
  ↑
test (testing/staging)
```

### Branch Structure

- **master**: Production-ready code only
- **develop**: Integration branch for features
- **test**: Staging/testing environment
- **feature/***: Individual feature branches
- **hotfix/***: Emergency production fixes
- **release/***: Release preparation branches

### Getting Started

1. Fork the repository
2. Clone your fork: `git clone https://github.com/YOUR_USERNAME/task-orchestrator`
3. Create a feature branch from `develop`: `git checkout -b feature/my-feature develop`
4. Make your changes
5. Run tests: `npm test`
6. Commit with conventional commits
7. Push and create a PR to `develop`

## Commit Message Convention

We use [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <description>

[optional body]

[optional footer(s)]
```

Types:
- **feat**: New feature
- **fix**: Bug fix
- **docs**: Documentation changes
- **style**: Code style changes (formatting, semicolons, etc)
- **refactor**: Code refactoring
- **perf**: Performance improvements
- **test**: Adding or updating tests
- **chore**: Build process or auxiliary tool changes
- **ci**: CI/CD changes

Examples:
```
feat(worker): add Python worker auto-reload
fix(api): handle missing task ID gracefully
docs(readme): update installation instructions
test(queue): add stress tests for high volume
```

## Code Standards

### TypeScript
- Follow the existing ESLint configuration
- Use TypeScript strict mode
- Add types for all function parameters and returns
- Document public APIs with JSDoc

### Python
- Follow PEP 8 style guide
- Use type hints for function signatures
- Document with docstrings (Google style)

### Testing
- Write unit tests for new features
- Maintain >80% code coverage
- Include integration tests for API changes
- Add stress tests for performance-critical paths

## Pull Request Process

1. Ensure all tests pass locally
2. Update documentation if needed
3. Fill out the PR template completely
4. Request review from maintainers
5. Address review feedback
6. Squash commits if requested
7. Merge will be performed by maintainers

## Reporting Issues

### Bug Reports
Include:
- Clear description of the bug
- Steps to reproduce
- Expected vs actual behavior
- Environment details (OS, Node.js version, etc.)
- Relevant logs or error messages

### Feature Requests
Include:
- Clear description of the feature
- Use case and motivation
- Proposed implementation approach
- Any relevant examples or references

## Development Setup

### Prerequisites
- Node.js 20+
- Python 3.9+ (for Python workers)
- PostgreSQL 15+
- Redis 7+
- Docker (optional, for containerized development)

### Local Development

```bash
# Install dependencies
npm install
cd workers/python && pip install -e ".[dev]" && cd ../..

# Setup database
psql -f schema.sql

# Configure environment
cp .env.example .env
# Edit .env with your settings

# Run in development mode
npm run dev          # API server
npm run worker       # Worker (another terminal)
npm run dashboard    # Dashboard (another terminal)
```

### Running Tests

```bash
# Run all tests
npm test

# Run with coverage
npm run test:unit

# Run integration tests
npm run test:integration

# Run Python tests
cd workers/python && pytest

# Run stress tests
npm run test:stress
```

## Release Process

See [RELEASE.md](./RELEASE.md) for details on the release workflow.

## Code of Conduct

### Our Standards
- Be respectful and inclusive
- Welcome newcomers
- Focus on constructive feedback
- Accept responsibility for mistakes

### Unacceptable Behavior
- Harassment or discrimination
- Trolling or inflammatory comments
- Public or private harassment
- Publishing others' private information

## Questions?

- GitHub Discussions: [github.com/kevin-claw-agent/task-orchestrator/discussions](https://github.com/kevin-claw-agent/task-orchestrator/discussions)
- Issues: [github.com/kevin-claw-agent/task-orchestrator/issues](https://github.com/kevin-claw-agent/task-orchestrator/issues)

## License

By contributing, you agree that your contributions will be licensed under the MIT License.
