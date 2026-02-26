# Task Orchestrator Deployment Guide

## Table of Contents

1. [Docker Compose Deployment](#docker-compose-deployment)
2. [Kubernetes Deployment](#kubernetes-deployment)
3. [High Availability Configuration](#high-availability-configuration)
4. [Monitoring and Alerting](#monitoring-and-alerting)
5. [Backup and Recovery](#backup-and-recovery)

---

## Docker Compose Deployment

### Quick Start

```bash
# Clone repository
git clone https://github.com/kevin-claw-agent/task-orchestrator
cd task-orchestrator

# Start all services
docker-compose -f docker/docker-compose.yml up -d

# Check status
docker-compose -f docker/docker-compose.yml ps

# View logs
docker-compose -f docker/docker-compose.yml logs -f
```

### Services

| Service | Port | Description |
|---------|------|-------------|
| api | 3002 | Task API server |
| worker | - | Node.js task worker |
| python-worker | - | Python task worker |
| dashboard | 3003 | Web dashboard |
| postgres | 5432 | Database |
| redis | 6379 | Queue broker |
| prometheus | 9090 | Metrics collection |
| grafana | 3004 | Metrics visualization |

### Environment Variables

Create `.env` file:

```bash
# Database
DATABASE_URL=postgresql://postgres:postgres@postgres:5432/task_orchestrator

# Redis
REDIS_URL=redis://redis:6379

# API
PORT=3002

# Dashboard
DASHBOARD_PORT=3003

# Workers
WORKER_NAME=worker
WORKER_CONCURRENCY=5
TASK_API_URL=http://api:3002
WORKER_TYPES=email.send,image.process
```

### Scaling Workers

```bash
# Scale Node.js workers
docker-compose -f docker/docker-compose.yml up -d --scale worker=5

# Scale Python workers
docker-compose -f docker/docker-compose.yml up -d --scale python-worker=3
```

---

## Kubernetes Deployment

### Prerequisites

- Kubernetes 1.24+
- kubectl configured
- Helm 3.x (optional)

### Namespace

```bash
kubectl create namespace task-orchestrator
```

### ConfigMap

```yaml
# k8s/configmap.yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: task-orchestrator-config
  namespace: task-orchestrator
data:
  DATABASE_URL: "postgresql://postgres:postgres@postgres:5432/task_orchestrator"
  REDIS_URL: "redis://redis:6379"
  PORT: "3002"
  DASHBOARD_PORT: "3003"
  WORKER_CONCURRENCY: "10"
  TASK_API_URL: "http://api:3002"
```

Apply:
```bash
kubectl apply -f k8s/configmap.yaml
```

### Secrets

```yaml
# k8s/secrets.yaml
apiVersion: v1
kind: Secret
metadata:
  name: task-orchestrator-secrets
  namespace: task-orchestrator
type: Opaque
stringData:
  DATABASE_PASSWORD: "your-secure-password"
  REDIS_PASSWORD: "your-redis-password"
```

Apply:
```bash
kubectl apply -f k8s/secrets.yaml
```

### PostgreSQL Deployment

```yaml
# k8s/postgres.yaml
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: postgres
  namespace: task-orchestrator
spec:
  serviceName: postgres
  replicas: 1
  selector:
    matchLabels:
      app: postgres
  template:
    metadata:
      labels:
        app: postgres
    spec:
      containers:
      - name: postgres
        image: postgres:15-alpine
        ports:
        - containerPort: 5432
        env:
        - name: POSTGRES_DB
          value: task_orchestrator
        - name: POSTGRES_USER
          value: postgres
        - name: POSTGRES_PASSWORD
          valueFrom:
            secretKeyRef:
              name: task-orchestrator-secrets
              key: DATABASE_PASSWORD
        volumeMounts:
        - name: postgres-storage
          mountPath: /var/lib/postgresql/data
        resources:
          requests:
            memory: "256Mi"
            cpu: "250m"
          limits:
            memory: "512Mi"
            cpu: "500m"
  volumeClaimTemplates:
  - metadata:
      name: postgres-storage
    spec:
      accessModes: ["ReadWriteOnce"]
      resources:
        requests:
          storage: 10Gi
---
apiVersion: v1
kind: Service
metadata:
  name: postgres
  namespace: task-orchestrator
spec:
  selector:
    app: postgres
  ports:
  - port: 5432
    targetPort: 5432
```

### Redis Deployment

```yaml
# k8s/redis.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: redis
  namespace: task-orchestrator
spec:
  replicas: 1
  selector:
    matchLabels:
      app: redis
  template:
    metadata:
      labels:
        app: redis
    spec:
      containers:
      - name: redis
        image: redis:7-alpine
        ports:
        - containerPort: 6379
        resources:
          requests:
            memory: "128Mi"
            cpu: "100m"
          limits:
            memory: "256Mi"
            cpu: "200m"
---
apiVersion: v1
kind: Service
metadata:
  name: redis
  namespace: task-orchestrator
spec:
  selector:
    app: redis
  ports:
  - port: 6379
    targetPort: 6379
```

### API Deployment

```yaml
# k8s/deployment.yaml (API)
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
  namespace: task-orchestrator
  labels:
    app: api
spec:
  replicas: 3
  selector:
    matchLabels:
      app: api
  template:
    metadata:
      labels:
        app: api
    spec:
      containers:
      - name: api
        image: task-orchestrator:latest
        ports:
        - containerPort: 3002
        envFrom:
        - configMapRef:
            name: task-orchestrator-config
        env:
        - name: DATABASE_PASSWORD
          valueFrom:
            secretKeyRef:
              name: task-orchestrator-secrets
              key: DATABASE_PASSWORD
        resources:
          requests:
            memory: "256Mi"
            cpu: "250m"
          limits:
            memory: "512Mi"
            cpu: "500m"
        livenessProbe:
          httpGet:
            path: /health
            port: 3002
          initialDelaySeconds: 30
          periodSeconds: 10
        readinessProbe:
          httpGet:
            path: /health
            port: 3002
          initialDelaySeconds: 5
          periodSeconds: 5
```

### Worker Deployment

```yaml
# k8s/worker-deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: worker
  namespace: task-orchestrator
  labels:
    app: worker
spec:
  replicas: 5
  selector:
    matchLabels:
      app: worker
  template:
    metadata:
      labels:
        app: worker
    spec:
      containers:
      - name: worker
        image: task-orchestrator:latest
        command: ["npm", "run", "worker"]
        envFrom:
        - configMapRef:
            name: task-orchestrator-config
        env:
        - name: DATABASE_PASSWORD
          valueFrom:
            secretKeyRef:
              name: task-orchestrator-secrets
              key: DATABASE_PASSWORD
        resources:
          requests:
            memory: "256Mi"
            cpu: "250m"
          limits:
            memory: "512Mi"
            cpu: "500m"
```

### Python Worker Deployment

```yaml
# k8s/python-worker-deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: python-worker
  namespace: task-orchestrator
  labels:
    app: python-worker
spec:
  replicas: 3
  selector:
    matchLabels:
      app: python-worker
  template:
    metadata:
      labels:
        app: python-worker
    spec:
      containers:
      - name: python-worker
        image: task-orchestrator-python:latest
        envFrom:
        - configMapRef:
            name: task-orchestrator-config
        env:
        - name: WORKER_TYPES
          value: "image.process,data.analysis"
        resources:
          requests:
            memory: "512Mi"
            cpu: "500m"
          limits:
            memory: "1Gi"
            cpu: "1000m"
```

### Dashboard Deployment

```yaml
# k8s/dashboard-deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: dashboard
  namespace: task-orchestrator
  labels:
    app: dashboard
spec:
  replicas: 2
  selector:
    matchLabels:
      app: dashboard
  template:
    metadata:
      labels:
        app: dashboard
    spec:
      containers:
      - name: dashboard
        image: task-orchestrator:latest
        command: ["npx", "tsx", "src/dashboard/index.ts"]
        ports:
        - containerPort: 3003
        envFrom:
        - configMapRef:
            name: task-orchestrator-config
        resources:
          requests:
            memory: "128Mi"
            cpu: "100m"
          limits:
            memory: "256Mi"
            cpu: "200m"
```

### Services

```yaml
# k8s/service.yaml
apiVersion: v1
kind: Service
metadata:
  name: api
  namespace: task-orchestrator
spec:
  type: LoadBalancer
  selector:
    app: api
  ports:
  - port: 80
    targetPort: 3002
    name: http
---
apiVersion: v1
kind: Service
metadata:
  name: dashboard
  namespace: task-orchestrator
spec:
  type: LoadBalancer
  selector:
    app: dashboard
  ports:
  - port: 80
    targetPort: 3003
    name: http
```

### Horizontal Pod Autoscaler

```yaml
# k8s/hpa.yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: api-hpa
  namespace: task-orchestrator
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: api
  minReplicas: 3
  maxReplicas: 10
  metrics:
  - type: Resource
    resource:
      name: cpu
      target:
        type: Utilization
        averageUtilization: 70
  - type: Resource
    resource:
      name: memory
      target:
        type: Utilization
        averageUtilization: 80
---
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: worker-hpa
  namespace: task-orchestrator
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: worker
  minReplicas: 5
  maxReplicas: 50
  metrics:
  - type: External
    external:
      metric:
        name: task_queue_depth
      target:
        type: AverageValue
        averageValue: "100"
```

### Apply All Configurations

```bash
kubectl apply -f k8s/configmap.yaml
kubectl apply -f k8s/secrets.yaml
kubectl apply -f k8s/postgres.yaml
kubectl apply -f k8s/redis.yaml
kubectl apply -f k8s/deployment.yaml
kubectl apply -f k8s/worker-deployment.yaml
kubectl apply -f k8s/python-worker-deployment.yaml
kubectl apply -f k8s/dashboard-deployment.yaml
kubectl apply -f k8s/service.yaml
kubectl apply -f k8s/hpa.yaml
```

---

## High Availability Configuration

### Database High Availability

#### PostgreSQL with Patroni

```yaml
# Use Patroni for PostgreSQL HA
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: postgres-ha
spec:
  replicas: 3
  # Patroni configuration for leader election and failover
```

#### Read Replicas

```yaml
# Separate read replica service
apiVersion: v1
kind: Service
metadata:
  name: postgres-read
spec:
  selector:
    app: postgres-replica
  ports:
  - port: 5432
```

### Redis High Availability

#### Redis Sentinel

```yaml
# Redis Sentinel for automatic failover
apiVersion: apps/v1
kind: Deployment
metadata:
  name: redis-sentinel
spec:
  replicas: 3
```

#### Redis Cluster

```bash
# Create Redis Cluster
redis-cli --cluster create \
  redis-0:6379 redis-1:6379 redis-2:6379 \
  redis-3:6379 redis-4:6379 redis-5:6379 \
  --cluster-replicas 1
```

### Multi-AZ Deployment

```yaml
# Pod anti-affinity for AZ distribution
affinity:
  podAntiAffinity:
    requiredDuringSchedulingIgnoredDuringExecution:
    - labelSelector:
        matchLabels:
          app: api
      topologyKey: topology.kubernetes.io/zone
```

---

## Monitoring and Alerting

### Prometheus Configuration

```yaml
# prometheus-config.yaml
global:
  scrape_interval: 15s
  evaluation_interval: 15s

scrape_configs:
  - job_name: 'task-orchestrator-api'
    static_configs:
      - targets: ['api:3002']
    metrics_path: /metrics

  - job_name: 'task-orchestrator-workers'
    kubernetes_sd_configs:
      - role: pod
        namespaces:
          names:
            - task-orchestrator
    relabel_configs:
      - source_labels: [__meta_kubernetes_pod_label_app]
        regex: worker
        action: keep
```

### Grafana Dashboard

Import the provided dashboard:
```bash
# Dashboard is automatically provisioned via ConfigMap
kubectl create configmap grafana-dashboards \
  --from-file=docker/grafana/dashboards/task-orchestrator.json
```

### AlertManager Rules

```yaml
# alert-rules.yaml
groups:
- name: task-orchestrator
  rules:
  - alert: HighQueueDepth
    expr: task_orchestrator_queue_depth{status="pending"} > 1000
    for: 5m
    labels:
      severity: warning
    annotations:
      summary: "High queue depth detected"
      description: "Queue {{ $labels.queue }} has {{ $value }} pending tasks"

  - alert: LowSuccessRate
    expr: task_orchestrator_success_rate{window="5m"} < 0.95
    for: 5m
    labels:
      severity: critical
    annotations:
      summary: "Low task success rate"
      description: "Success rate is {{ $value | humanizePercentage }}"

  - alert: NoActiveWorkers
    expr: task_orchestrator_workers_active == 0
    for: 1m
    labels:
      severity: critical
    annotations:
      summary: "No active workers"
      description: "No workers are currently active"

  - alert: WorkerHighMemoryUsage
    expr: container_memory_usage_bytes{container="worker"} / container_spec_memory_limit_bytes > 0.9
    for: 5m
    labels:
      severity: warning
    annotations:
      summary: "Worker high memory usage"
      description: "Worker memory usage is above 90%"

  - alert: DatabaseConnectionErrors
    expr: increase(task_orchestrator_db_errors_total[5m]) > 10
    for: 2m
    labels:
      severity: critical
    annotations:
      summary: "Database connection errors"
      description: "{{ $value }} database errors in last 5 minutes"
```

### PagerDuty Integration

```yaml
# alertmanager-config.yaml
receivers:
- name: 'pagerduty'
  pagerduty_configs:
  - service_key: '<your-pagerduty-key>'
    severity: '{{ .CommonLabels.severity }}'
    description: '{{ .CommonAnnotations.summary }}'
```

### Slack Integration

```yaml
receivers:
- name: 'slack'
  slack_configs:
  - api_url: '<your-slack-webhook>'
    channel: '#alerts'
    title: '{{ .CommonAnnotations.summary }}'
    text: '{{ .CommonAnnotations.description }}'
```

---

## Backup and Recovery

### Database Backup

#### Automated Backups

```yaml
# CronJob for database backups
apiVersion: batch/v1
kind: CronJob
metadata:
  name: postgres-backup
  namespace: task-orchestrator
spec:
  schedule: "0 2 * * *"  # Daily at 2 AM
  jobTemplate:
    spec:
      template:
        spec:
          containers:
          - name: backup
            image: postgres:15-alpine
            command:
            - /bin/sh
            - -c
            - |
              pg_dump \
                --host=postgres \
                --username=postgres \
                --dbname=task_orchestrator \
                --format=custom \
                --file=/backup/task_orchestrator_$(date +%Y%m%d_%H%M%S).dump
            env:
            - name: PGPASSWORD
              valueFrom:
                secretKeyRef:
                  name: task-orchestrator-secrets
                  key: DATABASE_PASSWORD
            volumeMounts:
            - name: backup-volume
              mountPath: /backup
          volumes:
          - name: backup-volume
            persistentVolumeClaim:
              claimName: backup-pvc
          restartPolicy: OnFailure
```

#### Point-in-Time Recovery

```bash
# Enable WAL archiving in PostgreSQL
wal_level = replica
archive_mode = on
archive_command = 'cp %p /archive/%f'
max_wal_senders = 3
```

### Redis Backup

```bash
# Automated RDB snapshots
save 900 1
save 300 10
save 60 10000

# Backup script
#!/bin/bash
redis-cli BGSAVE
sleep 5
cp /data/dump.rdb /backup/redis_$(date +%Y%m%d_%H%M%S).rdb
```

### Disaster Recovery

#### Recovery Procedures

1. **Database Recovery**
```bash
# Restore from backup
pg_restore --host=postgres --username=postgres \
  --dbname=task_orchestrator --clean \
  /backup/task_orchestrator_20240115_020000.dump
```

2. **Redis Recovery**
```bash
# Stop Redis
cp /backup/redis_20240115_020000.rdb /data/dump.rdb
# Start Redis
```

3. **Task Replay**
```bash
# If tasks are lost, replay from application logs
# This requires application-level logging of all task creations
```

---

## Security Best Practices

### Network Policies

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: task-orchestrator-policy
  namespace: task-orchestrator
spec:
  podSelector:
    matchLabels:
      app: api
  policyTypes:
  - Ingress
  - Egress
  ingress:
  - from:
    - namespaceSelector:
        matchLabels:
          name: ingress-nginx
    ports:
    - protocol: TCP
      port: 3002
  egress:
  - to:
    - podSelector:
        matchLabels:
          app: postgres
    ports:
    - protocol: TCP
      port: 5432
  - to:
    - podSelector:
        matchLabels:
          app: redis
    ports:
    - protocol: TCP
      port: 6379
```

### Pod Security

```yaml
securityContext:
  runAsNonRoot: true
  runAsUser: 1000
  fsGroup: 1000
  seccompProfile:
    type: RuntimeDefault
  capabilities:
    drop:
    - ALL
```

### TLS Configuration

```yaml
# Ingress with TLS
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: task-orchestrator
  annotations:
    cert-manager.io/cluster-issuer: "letsencrypt"
spec:
  tls:
  - hosts:
    - api.example.com
    - dashboard.example.com
    secretName: task-orchestrator-tls
  rules:
  - host: api.example.com
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: api
            port:
              number: 80
```

---

## Troubleshooting

### Common Issues

#### Pod Not Starting
```bash
# Check events
kubectl get events --namespace task-orchestrator

# Check logs
kubectl logs deployment/api --namespace task-orchestrator

# Check resource usage
kubectl top pods --namespace task-orchestrator
```

#### Database Connection Issues
```bash
# Test connection
kubectl run -it --rm debug --image=postgres:15-alpine -- \
  psql postgres://postgres@postgres/task_orchestrator

# Check connection pool
kubectl exec -it deployment/api -- \
  node -e "console.log(require('./src/task-api').pg.totalCount)"
```

#### Queue Backlog
```bash
# Check queue depth
kubectl exec -it deployment/redis -- redis-cli LLEN bull:tasks:wait

# Scale workers
kubectl scale deployment worker --replicas=10 --namespace task-orchestrator
```

### Debugging Commands

```bash
# Port forward for local debugging
kubectl port-forward service/api 3002:80 --namespace task-orchestrator
kubectl port-forward service/dashboard 3003:80 --namespace task-orchestrator

# Execute commands in pod
kubectl exec -it deployment/worker -- /bin/sh

# Copy files from pod
kubectl cp task-orchestrator/worker-xxx:/app/logs ./logs
```
