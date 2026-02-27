/**
 * Task Orchestrator Demo Application
 * Pure vanilla JS with modern ES6+ features
 */

// ===== Configuration =====
const CONFIG = {
  API_BASE_URL: 'http://localhost:3002',
  DASHBOARD_URL: 'http://localhost:3003',
  POLL_INTERVAL: 2000,
  MAX_LOG_ENTRIES: 100,
  CHART_POINTS: 30
};

// ===== State Management =====
const state = {
  currentTab: 'dashboard',
  tasks: [],
  workers: [],
  stats: {
    pending: 0,
    running: 0,
    completed: 0,
    failed: 0,
    activeWorkers: 0,
    totalProcessed: 0
  },
  queueHistory: [],
  taskHistory: [],
  demo: {
    selectedPreset: null,
    taskIds: [],
    completed: 0,
    failed: 0
  },
  connectionStatus: 'disconnected',
  page: 1,
  pageSize: 20
};

// ===== Utility Functions =====
const utils = {
  formatDate(date) {
    if (!date) return '-';
    const d = new Date(date);
    return d.toLocaleString('zh-CN', { 
      month: 'short', 
      day: 'numeric', 
      hour: '2-digit', 
      minute: '2-digit' 
    });
  },

  formatDuration(ms) {
    if (!ms || ms < 0) return '-';
    if (ms < 1000) return `${ms}ms`;
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
    return `${(ms / 60000).toFixed(1)}m`;
  },

  truncateId(id, length = 8) {
    if (!id) return '-';
    return id.length > length ? id.substring(0, length) + '...' : id;
  },

  debounce(fn, delay) {
    let timeout;
    return (...args) => {
      clearTimeout(timeout);
      timeout = setTimeout(() => fn(...args), delay);
    };
  },

  deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  },

  generateId() {
    return Math.random().toString(36).substring(2, 15);
  }
};

// ===== API Client =====
const api = {
  async request(endpoint, options = {}) {
    const url = `${CONFIG.API_BASE_URL}${endpoint}`;
    const defaultOptions = {
      headers: {
        'Content-Type': 'application/json'
      }
    };
    
    try {
      const response = await fetch(url, { ...defaultOptions, ...options });
      if (!response.ok) {
        const error = await response.json().catch(() => ({ error: 'Unknown error' }));
        throw new Error(error.error || `HTTP ${response.status}`);
      }
      return await response.json();
    } catch (err) {
      console.error(`API Error (${endpoint}):`, err);
      throw err;
    }
  },

  async getTasks(filters = {}) {
    const params = new URLSearchParams();
    if (filters.status) params.append('status', filters.status);
    if (filters.type) params.append('type', filters.type);
    if (filters.limit) params.append('limit', filters.limit);
    if (filters.offset) params.append('offset', filters.offset);
    
    const query = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/tasks${query}`);
  },

  async getTask(id) {
    return this.request(`/tasks/${id}`);
  },

  async createTask(data) {
    return this.request('/tasks', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async cancelTask(id) {
    return this.request(`/tasks/${id}/cancel`, { method: 'POST' });
  },

  async getStats() {
    // Get stats from dashboard API
    try {
      const response = await fetch(`${CONFIG.DASHBOARD_URL}/api/stats`);
      if (response.ok) {
        return await response.json();
      }
    } catch (err) {
      console.error('Dashboard API error:', err);
    }
    return null;
  },

  async getWorkers() {
    try {
      const response = await fetch(`${CONFIG.DASHBOARD_URL}/api/workers`);
      if (response.ok) {
        const data = await response.json();
        return data.workers || [];
      }
    } catch (err) {
      console.error('Workers API error:', err);
    }
    return [];
  },

  async getDashboardTasks() {
    try {
      const response = await fetch(`${CONFIG.DASHBOARD_URL}/api/tasks?limit=50`);
      if (response.ok) {
        const data = await response.json();
        return data.tasks || [];
      }
    } catch (err) {
      console.error('Tasks API error:', err);
    }
    return [];
  }
};

// ===== Chart Drawing =====
const charts = {
  init() {
    this.resize();
    window.addEventListener('resize', () => this.resize());
  },

  resize() {
    document.querySelectorAll('canvas').forEach(canvas => {
      const rect = canvas.parentElement.getBoundingClientRect();
      canvas.width = rect.width * window.devicePixelRatio;
      canvas.height = (canvas.height || 200) * window.devicePixelRatio;
      const ctx = canvas.getContext('2d');
      ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
    });
  },

  drawLine(canvasId, data, options = {}) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    
    const ctx = canvas.getContext('2d');
    const width = canvas.width / window.devicePixelRatio;
    const height = canvas.height / window.devicePixelRatio;
    
    ctx.clearRect(0, 0, width, height);
    
    if (data.length < 2) return;
    
    const { color = '#3b82f6', fill = true, gradient = true } = options;
    
    const max = Math.max(...data, 1);
    const min = Math.min(...data, 0);
    const range = max - min || 1;
    
    const padding = 20;
    const chartWidth = width - padding * 2;
    const chartHeight = height - padding * 2;
    
    // Draw grid
    ctx.strokeStyle = 'rgba(71, 85, 105, 0.3)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = padding + (chartHeight / 4) * i;
      ctx.beginPath();
      ctx.moveTo(padding, y);
      ctx.lineTo(width - padding, y);
      ctx.stroke();
    }
    
    // Draw line
    ctx.beginPath();
    data.forEach((value, index) => {
      const x = padding + (chartWidth / (data.length - 1)) * index;
      const y = padding + chartHeight - ((value - min) / range) * chartHeight;
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
    
    // Fill area
    if (fill) {
      ctx.lineTo(width - padding, height - padding);
      ctx.lineTo(padding, height - padding);
      ctx.closePath();
      
      if (gradient) {
        const gradientFill = ctx.createLinearGradient(0, padding, 0, height - padding);
        gradientFill.addColorStop(0, color + '40');
        gradientFill.addColorStop(1, color + '00');
        ctx.fillStyle = gradientFill;
      } else {
        ctx.fillStyle = color + '20';
      }
      ctx.fill();
    }
    
    // Draw points
    ctx.fillStyle = color;
    data.forEach((value, index) => {
      if (index % 5 === 0 || index === data.length - 1) {
        const x = padding + (chartWidth / (data.length - 1)) * index;
        const y = padding + chartHeight - ((value - min) / range) * chartHeight;
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  },

  drawBar(canvasId, data, labels, options = {}) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    
    const ctx = canvas.getContext('2d');
    const width = canvas.width / window.devicePixelRatio;
    const height = canvas.height / window.devicePixelRatio;
    
    ctx.clearRect(0, 0, width, height);
    
    if (!data.length) return;
    
    const { colors = ['#3b82f6', '#10b981', '#ef4444'] } = options;
    
    const padding = 30;
    const chartWidth = width - padding * 2;
    const chartHeight = height - padding * 2;
    const barWidth = chartWidth / data.length * 0.6;
    const barSpacing = chartWidth / data.length;
    
    const max = Math.max(...data, 1);
    
    data.forEach((value, index) => {
      const x = padding + barSpacing * index + (barSpacing - barWidth) / 2;
      const barHeight = (value / max) * chartHeight;
      const y = height - padding - barHeight;
      
      ctx.fillStyle = colors[index % colors.length];
      ctx.fillRect(x, y, barWidth, barHeight);
      
      // Label
      if (labels && labels[index]) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '10px Inter';
        ctx.textAlign = 'center';
        ctx.fillText(labels[index], x + barWidth / 2, height - 10);
      }
    });
  },

  drawPie(canvasId, data, labels, colors) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    
    const ctx = canvas.getContext('2d');
    const width = canvas.width / window.devicePixelRatio;
    const height = canvas.height / window.devicePixelRatio;
    const centerX = width / 2;
    const centerY = height / 2;
    const radius = Math.min(width, height) / 2 - 20;
    
    ctx.clearRect(0, 0, width, height);
    
    const total = data.reduce((a, b) => a + b, 0);
    if (!total) return;
    
    let currentAngle = -Math.PI / 2;
    
    data.forEach((value, index) => {
      const sliceAngle = (value / total) * Math.PI * 2;
      
      ctx.beginPath();
      ctx.moveTo(centerX, centerY);
      ctx.arc(centerX, centerY, radius, currentAngle, currentAngle + sliceAngle);
      ctx.closePath();
      ctx.fillStyle = colors[index % colors.length];
      ctx.fill();
      
      // Label
      const labelAngle = currentAngle + sliceAngle / 2;
      const labelX = centerX + Math.cos(labelAngle) * (radius * 0.7);
      const labelY = centerY + Math.sin(labelAngle) * (radius * 0.7);
      
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 12px Inter';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${Math.round((value / total) * 100)}%`, labelX, labelY);
      
      currentAngle += sliceAngle;
    });
  }
};

// ===== UI Components =====
const ui = {
  init() {
    this.bindNavigation();
    this.bindModals();
    this.bindFilters();
    this.bindDemo();
    this.updateConnectionStatus('connecting');
  },

  bindNavigation() {
    document.querySelectorAll('.nav-item[data-tab]').forEach(item => {
      item.addEventListener('click', (e) => {
        e.preventDefault();
        const tab = item.dataset.tab;
        this.switchTab(tab);
      });
    });
  },

  switchTab(tab) {
    state.currentTab = tab;
    
    // Update nav
    document.querySelectorAll('.nav-item').forEach(item => {
      item.classList.toggle('active', item.dataset.tab === tab);
    });
    
    // Update content
    document.querySelectorAll('.tab-content').forEach(content => {
      content.classList.toggle('active', content.id === tab);
    });
    
    // Refresh data based on tab
    if (tab === 'tasks') dataManager.refreshTasks();
    if (tab === 'workers') dataManager.refreshWorkers();
    if (tab === 'queues') dataManager.refreshQueueData();
  },

  bindModals() {
    // Create task modal
    const createModal = document.getElementById('create-task-modal');
    
    document.getElementById('btn-create-task')?.addEventListener('click', () => {
      createModal.classList.add('active');
    });
    
    document.getElementById('btn-submit-task')?.addEventListener('click', async () => {
      await this.submitCreateTask();
    });
    
    // Task detail modal
    const detailModal = document.getElementById('task-detail-modal');
    
    document.querySelectorAll('.modal-close').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.target.closest('.modal').classList.remove('active');
      });
    });
    
    document.querySelectorAll('.modal-overlay').forEach(overlay => {
      overlay.addEventListener('click', () => {
        overlay.closest('.modal').classList.remove('active');
      });
    });
    
    // Cancel task
    document.getElementById('btn-cancel-task')?.addEventListener('click', async () => {
      const taskId = detailModal.dataset.taskId;
      if (taskId) {
        await taskManager.cancelTask(taskId);
        detailModal.classList.remove('active');
      }
    });
    
    // Retry task
    document.getElementById('btn-retry-task')?.addEventListener('click', async () => {
      const taskId = detailModal.dataset.taskId;
      if (taskId) {
        await taskManager.retryTask(taskId);
        detailModal.classList.remove('active');
      }
    });
  },

  bindFilters() {
    // Search
    const searchInput = document.getElementById('task-search');
    if (searchInput) {
      searchInput.addEventListener('input', utils.debounce(() => {
        dataManager.refreshTasks();
      }, 300));
    }
    
    // Status filter
    document.getElementById('filter-status')?.addEventListener('change', () => {
      dataManager.refreshTasks();
    });
    
    // Type filter
    document.getElementById('filter-type')?.addEventListener('change', () => {
      dataManager.refreshTasks();
    });
    
    // Refresh button
    document.getElementById('btn-refresh-tasks')?.addEventListener('click', () => {
      dataManager.refreshTasks();
    });
    
    // Pagination
    document.getElementById('btn-prev')?.addEventListener('click', () => {
      if (state.page > 1) {
        state.page--;
        dataManager.refreshTasks();
      }
    });
    
    document.getElementById('btn-next')?.addEventListener('click', () => {
      state.page++;
      dataManager.refreshTasks();
    });
  },

  bindDemo() {
    // Preset selection
    document.querySelectorAll('.preset-card').forEach(card => {
      card.addEventListener('click', () => {
        document.querySelectorAll('.preset-card').forEach(c => c.classList.remove('selected'));
        card.classList.add('selected');
        state.demo.selectedPreset = card.dataset.preset;
        document.getElementById('btn-run-demo').disabled = false;
      });
    });
    
    // Run demo
    document.getElementById('btn-run-demo')?.addEventListener('click', () => {
      demoManager.run();
    });
    
    // Clear logs
    document.getElementById('btn-clear-logs')?.addEventListener('click', () => {
      document.getElementById('demo-logs').innerHTML = '';
    });
  },

  async submitCreateTask() {
    const form = document.getElementById('create-task-form');
    const formData = new FormData(form);
    
    try {
      const payload = JSON.parse(formData.get('payload') || '{}');
      
      const task = await api.createTask({
        type: formData.get('type'),
        payload,
        priority: parseInt(formData.get('priority')) || 5,
        maxRetries: parseInt(formData.get('maxRetries')) || 3,
        scheduledAt: formData.get('scheduledAt') || undefined
      });
      
      this.showNotification('任务创建成功', 'success');
      document.getElementById('create-task-modal').classList.remove('active');
      form.reset();
      dataManager.refreshTasks();
    } catch (err) {
      this.showNotification(`创建失败: ${err.message}`, 'error');
    }
  },

  updateConnectionStatus(status) {
    state.connectionStatus = status;
    const indicator = document.getElementById('connection-status');
    const text = document.getElementById('connection-text');
    
    indicator.className = 'status-indicator';
    
    switch (status) {
      case 'connected':
        indicator.classList.add('connected');
        text.textContent = '已连接';
        break;
      case 'error':
        indicator.classList.add('error');
        text.textContent = '连接失败';
        break;
      default:
        text.textContent = '连接中...';
    }
  },

  showNotification(message, type = 'info') {
    // Simple console log for now, could be enhanced with toast notifications
    console.log(`[${type.toUpperCase()}] ${message}`);
  },

  renderTasksTable(tasks, containerId) {
    const tbody = document.querySelector(`#${containerId} tbody`);
    if (!tbody) return;
    
    if (!tasks.length) {
      tbody.innerHTML = `
        <tr><td colspan="7" class="empty-state">
          <p>暂无任务</p>
        </td></tr>
      `;
      return;
    }
    
    tbody.innerHTML = tasks.map(task => `
      <tr data-task-id="${task.id}">
        <td class="truncate" title="${task.id}">${utils.truncateId(task.id)}</td>
        <td>${task.type}</td>
        <td><span class="status-badge ${task.status}">${this.translateStatus(task.status)}</span></td>
        <td><span class="priority-badge ${this.getPriorityClass(task.priority)}">${task.priority}</span></td>
        <td>${task.max_retries || 3}</td>
        <td>${utils.formatDate(task.created_at)}</td>
        <td>
          <div class="table-actions">
            <button class="btn-view" onclick="taskManager.viewTask('${task.id}')">查看</button>
            ${task.status === 'pending' ? `<button class="btn-cancel" onclick="taskManager.cancelTask('${task.id}')">取消</button>` : ''}
            ${task.status === 'failed' ? `<button class="btn-retry" onclick="taskManager.retryTask('${task.id}')">重试</button>` : ''}
          </div>
        </td>
      </tr>
    `).join('');
  },

  renderWorkers(workers) {
    const grid = document.getElementById('workers-grid');
    const tbody = document.querySelector('#workers-table tbody');
    
    if (!grid || !tbody) return;
    
    // Render cards
    if (!workers.length) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/>
            <line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>
          </svg>
          <h4>暂无活跃 Worker</h4>
          <p>请启动 Worker 节点以查看监控信息</p>
        </div>
      `;
    } else {
      grid.innerHTML = workers.map(worker => `
        <div class="worker-card">
          <div class="worker-card-header">
            <div class="worker-card-title">
              <div class="worker-card-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/>
                  <line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>
                </svg>
              </div>
              <div>
                <div class="worker-card-name">${worker.name || 'Worker'}</div>
                <div class="worker-card-runtime">${worker.runtime || 'node'} • ${worker.concurrency || 5} 并发</div>
              </div>
            </div>
            <span class="status-badge ${worker.status === 'active' ? 'online' : 'offline'}">
              ${worker.status === 'active' ? '在线' : '离线'}
            </span>
          </div>
          <div class="worker-card-stats">
            <div class="worker-stat">
              <div class="worker-stat-value">${worker.tasks_processed || 0}</div>
              <div class="worker-stat-label">已处理</div>
            </div>
            <div class="worker-stat">
              <div class="worker-stat-value">${worker.tasks_failed || 0}</div>
              <div class="worker-stat-label">失败数</div>
            </div>
          </div>
          <div class="worker-card-footer">
            <span>ID: ${utils.truncateId(worker.id)}</span>
            <span class="heartbeat">
              <span class="heartbeat-dot"></span>
              心跳正常
            </span>
          </div>
        </div>
      `).join('');
    }
    
    // Render table
    tbody.innerHTML = workers.map(worker => `
      <tr>
        <td class="truncate">${utils.truncateId(worker.id)}</td>
        <td>${worker.name || '-'}</td>
        <td><code>${worker.runtime || 'node'}</code></td>
        <td>${worker.concurrency || 5}</td>
        <td><span class="status-badge ${worker.status === 'active' ? 'online' : 'offline'}">
          ${worker.status === 'active' ? '在线' : '离线'}
        </span></td>
        <td>${utils.formatDate(worker.last_heartbeat)}</td>
      </tr>
    `).join('');
  },

  renderStats(stats) {
    document.getElementById('stat-pending').textContent = stats.pending || 0;
    document.getElementById('stat-running').textContent = stats.running || 0;
    document.getElementById('stat-completed').textContent = stats.completed || 0;
    document.getElementById('stat-failed').textContent = stats.failed || 0;
    document.getElementById('stat-workers').textContent = stats.activeWorkers || 0;
    
    const total = (stats.completed || 0) + (stats.failed || 0);
    const successRate = total > 0 ? Math.round((stats.completed / total) * 100) : 0;
    document.getElementById('stat-success-rate').textContent = `${successRate}%`;
    
    // Update badge
    const badge = document.getElementById('pending-badge');
    if (badge) {
      badge.textContent = stats.pending || 0;
      badge.style.display = stats.pending > 0 ? 'block' : 'none';
    }
  },

  translateStatus(status) {
    const map = {
      pending: '待处理',
      running: '运行中',
      completed: '已完成',
      failed: '失败',
      cancelled: '已取消'
    };
    return map[status] || status;
  },

  getPriorityClass(priority) {
    if (priority >= 8) return 'priority-high';
    if (priority >= 5) return 'priority-medium';
    return 'priority-low';
  },

  addLogEntry(message, type = 'info') {
    const logs = document.getElementById('demo-logs');
    if (!logs) return;
    
    const time = new Date().toLocaleTimeString('zh-CN');
    const entry = document.createElement('div');
    entry.className = `log-entry ${type}`;
    entry.innerHTML = `
      <span class="log-time">[${time}]</span>
      <span class="log-message">${message}</span>
    `;
    
    logs.appendChild(entry);
    logs.scrollTop = logs.scrollHeight;
    
    // Limit entries
    while (logs.children.length > CONFIG.MAX_LOG_ENTRIES) {
      logs.removeChild(logs.firstChild);
    }
  },

  updateDemoProgress(total, completed, failed) {
    document.getElementById('demo-total').textContent = total;
    document.getElementById('demo-completed').textContent = completed;
    document.getElementById('demo-failed').textContent = failed;
    
    const percentage = total > 0 ? ((completed + failed) / total) * 100 : 0;
    document.getElementById('demo-progress-fill').style.width = `${percentage}%`;
  }
};

// ===== Task Manager =====
const taskManager = {
  async viewTask(id) {
    try {
      const data = await api.getTask(id);
      const modal = document.getElementById('task-detail-modal');
      const content = document.getElementById('task-detail-content');
      
      const task = data.task || data;
      const runs = data.runs || [];
      
      modal.dataset.taskId = id;
      
      content.innerHTML = `
        <div class="task-detail-grid">
          <div class="detail-item">
            <div class="detail-label">任务 ID</div>
            <div class="detail-value code">${task.id}</div>
          </div>
          <div class="detail-item">
            <div class="detail-label">类型</div>
            <div class="detail-value">${task.type}</div>
          </div>
          <div class="detail-item">
            <div class="detail-label">状态</div>
            <div class="detail-value">
              <span class="status-badge ${task.status}">${ui.translateStatus(task.status)}</span>
            </div>
          </div>
          <div class="detail-item">
            <div class="detail-label">优先级</div>
            <div class="detail-value">${task.priority}</div>
          </div>
          <div class="detail-item">
            <div class="detail-label">创建时间</div>
            <div class="detail-value">${utils.formatDate(task.created_at)}</div>
          </div>
          <div class="detail-item">
            <div class="detail-label">更新时间</div>
            <div class="detail-value">${utils.formatDate(task.updated_at)}</div>
          </div>
          <div class="detail-item detail-full">
            <div class="detail-label">Payload</div>
            <div class="detail-value code"><pre>${JSON.stringify(task.payload, null, 2)}</pre></div>
          </div>
          ${runs.length ? `
          <div class="detail-item detail-full">
            <div class="detail-label">执行历史</div>
            <div class="detail-value">
              <table class="data-table">
                <thead>
                  <tr><th>尝试</th><th>状态</th><th>开始时间</th><th>结束时间</th><th>结果</th></tr>
                </thead>
                <tbody>
                  ${runs.map(run => `
                    <tr>
                      <td>#${run.attempt}</td>
                      <td><span class="status-badge ${run.status}">${ui.translateStatus(run.status)}</span></td>
                      <td>${utils.formatDate(run.started_at)}</td>
                      <td>${utils.formatDate(run.ended_at)}</td>
                      <td><code>${run.result ? JSON.stringify(run.result).substring(0, 50) : '-'}</code></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
          ` : ''}
        </div>
      `;
      
      // Show/hide action buttons
      document.getElementById('btn-cancel-task').style.display = 
        task.status === 'pending' ? 'block' : 'none';
      document.getElementById('btn-retry-task').style.display = 
        task.status === 'failed' ? 'block' : 'none';
      
      modal.classList.add('active');
    } catch (err) {
      ui.showNotification(`加载任务详情失败: ${err.message}`, 'error');
    }
  },

  async cancelTask(id) {
    try {
      await api.cancelTask(id);
      ui.showNotification('任务已取消', 'success');
      dataManager.refreshTasks();
    } catch (err) {
      ui.showNotification(`取消失败: ${err.message}`, 'error');
    }
  },

  async retryTask(id) {
    try {
      // Get task details first
      const data = await api.getTask(id);
      const task = data.task || data;
      
      // Create new task with same parameters
      await api.createTask({
        type: task.type,
        payload: task.payload,
        priority: task.priority,
        maxRetries: task.max_retries
      });
      
      ui.showNotification('任务已重试', 'success');
      dataManager.refreshTasks();
    } catch (err) {
      ui.showNotification(`重试失败: ${err.message}`, 'error');
    }
  }
};

// ===== Data Manager =====
const dataManager = {
  async init() {
    charts.init();
    this.startPolling();
    await this.refreshAll();
  },

  startPolling() {
    setInterval(() => this.refreshAll(), CONFIG.POLL_INTERVAL);
  },

  async refreshAll() {
    await Promise.all([
      this.refreshStats(),
      this.refreshWorkers(),
      this.refreshTasks()
    ]);
  },

  async refreshStats() {
    try {
      const stats = await api.getStats();
      if (stats) {
        state.stats = stats;
        ui.renderStats(stats);
        
        // Update charts data
        state.queueHistory.push(stats.pending || 0);
        if (state.queueHistory.length > CONFIG.CHART_POINTS) {
          state.queueHistory.shift();
        }
        
        const completed = stats.completedLastMinute || 0;
        const failed = stats.failedLastMinute || 0;
        state.taskHistory.push({ completed, failed });
        if (state.taskHistory.length > CONFIG.CHART_POINTS) {
          state.taskHistory.shift();
        }
        
        // Update charts
        charts.drawLine('queue-chart', state.queueHistory, { color: '#f59e0b' });
        charts.drawLine('tasks-chart', state.taskHistory.map(h => h.completed), { color: '#10b981' });
        
        ui.updateConnectionStatus('connected');
      }
    } catch (err) {
      ui.updateConnectionStatus('error');
    }
  },

  async refreshWorkers() {
    try {
      const workers = await api.getWorkers();
      state.workers = workers;
      ui.renderWorkers(workers);
    } catch (err) {
      console.error('Failed to refresh workers:', err);
    }
  },

  async refreshTasks() {
    const filters = {
      status: document.getElementById('filter-status')?.value || '',
      type: document.getElementById('filter-type')?.value || '',
      limit: state.pageSize,
      offset: (state.page - 1) * state.pageSize
    };
    
    const search = document.getElementById('task-search')?.value || '';
    
    try {
      let tasks;
      
      if (state.currentTab === 'dashboard') {
        // Use dashboard API for recent tasks
        tasks = await api.getDashboardTasks();
        state.tasks = tasks;
        ui.renderTasksTable(tasks.slice(0, 10), 'recent-tasks-table');
      } else {
        // Use main API with filters
        const response = await api.getTasks(filters);
        tasks = response.tasks || [];
        state.tasks = tasks;
        ui.renderTasksTable(tasks, 'tasks-table');
        
        // Update pagination
        document.getElementById('page-current').textContent = state.page;
        document.getElementById('btn-prev').disabled = state.page === 1;
        document.getElementById('btn-next').disabled = tasks.length < state.pageSize;
      }
      
      // Update type filter options
      this.updateTypeFilter(tasks);
    } catch (err) {
      console.error('Failed to refresh tasks:', err);
    }
  },

  updateTypeFilter(tasks) {
    const select = document.getElementById('filter-type');
    if (!select) return;
    
    const types = [...new Set(tasks.map(t => t.type))];
    const currentValue = select.value;
    
    // Keep existing options and add new ones
    const existingTypes = Array.from(select.options).map(o => o.value).filter(v => v);
    const newTypes = types.filter(t => !existingTypes.includes(t));
    
    newTypes.forEach(type => {
      const option = document.createElement('option');
      option.value = type;
      option.textContent = type;
      select.appendChild(option);
    });
    
    select.value = currentValue;
  },

  async refreshQueueData() {
    // Update queue depth chart
    charts.drawLine('queue-depth-chart', state.queueHistory, { color: '#3b82f6' });
    
    // Update success rate chart
    const total = state.stats.completed + state.stats.failed;
    const successRate = total > 0 ? (state.stats.completed / total) * 100 : 0;
    charts.drawBar('success-rate-chart', [successRate, 100 - successRate], ['成功', '失败'], ['#10b981', '#ef4444']);
    
    // Update latency chart (mock data for demo)
    const latencyData = [5, 12, 25, 45, 30, 20, 15, 8, 5, 3];
    charts.drawBar('latency-chart', latencyData, ['0-10ms', '10-50ms', '50-100ms', '100-500ms', '500ms-1s', '1-2s', '2-5s', '5-10s', '10-30s', '>30s']);
    
    // Refresh failed tasks
    try {
      const response = await api.getTasks({ status: 'failed', limit: 10 });
      const failedTasks = response.tasks || [];
      this.renderFailedTasks(failedTasks);
    } catch (err) {
      console.error('Failed to refresh failed tasks:', err);
    }
  },

  renderFailedTasks(tasks) {
    const tbody = document.querySelector('#failed-tasks-table tbody');
    if (!tbody) return;
    
    if (!tasks.length) {
      tbody.innerHTML = `
        <tr><td colspan="5" class="empty-state"><p>暂无失败任务 🎉</p></td></tr>
      `;
      return;
    }
    
    tbody.innerHTML = tasks.map(task => `
      <tr>
        <td class="truncate" title="${task.id}">${utils.truncateId(task.id)}</td>
        <td>${task.type}</td>
        <td><code>${task.error_message || 'Unknown error'}</code></td>
        <td>${utils.formatDate(task.updated_at)}</td>
        <td>
          <div class="table-actions">
            <button class="btn-view" onclick="taskManager.viewTask('${task.id}')">查看</button>
            <button class="btn-retry" onclick="taskManager.retryTask('${task.id}')">重试</button>
          </div>
        </td>
      </tr>
    `).join('');
  }
};

// ===== Demo Manager =====
const demoManager = {
  async run() {
    const preset = state.demo.selectedPreset;
    if (!preset) return;
    
    state.demo.taskIds = [];
    state.demo.completed = 0;
    state.demo.failed = 0;
    
    ui.updateDemoProgress(0, 0, 0);
    
    switch (preset) {
      case 'simple':
        await this.runSimpleDemo();
        break;
      case 'batch':
        await this.runBatchDemo();
        break;
      case 'priority':
        await this.runPriorityDemo();
        break;
      case 'retry':
        await this.runRetryDemo();
        break;
    }
  },

  async runSimpleDemo() {
    ui.addLogEntry('开始简单任务演示...', 'info');
    
    try {
      const task = await api.createTask({
        type: 'email.send',
        payload: { to: 'user@example.com', subject: 'Hello', body: 'Test email' },
        priority: 5
      });
      
      state.demo.taskIds = [task.id];
      ui.updateDemoProgress(1, 0, 0);
      ui.addLogEntry(`任务创建成功: ${utils.truncateId(task.id)}`, 'success');
      
      this.monitorTasks();
    } catch (err) {
      ui.addLogEntry(`任务创建失败: ${err.message}`, 'error');
    }
  },

  async runBatchDemo() {
    ui.addLogEntry('开始批量任务演示 (10个任务)...', 'info');
    
    const types = ['email.send', 'image.process', 'data.sync', 'webhook.call', 'report.generate'];
    const tasks = [];
    
    for (let i = 0; i < 10; i++) {
      try {
        const task = await api.createTask({
          type: types[i % types.length],
          payload: { index: i, batchId: `batch-${Date.now()}` },
          priority: Math.floor(Math.random() * 10) + 1
        });
        tasks.push(task.id);
        ui.addLogEntry(`任务 ${i + 1}/10 创建: ${utils.truncateId(task.id)}`, 'info');
      } catch (err) {
        ui.addLogEntry(`任务 ${i + 1} 创建失败: ${err.message}`, 'error');
      }
    }
    
    state.demo.taskIds = tasks;
    ui.updateDemoProgress(tasks.length, 0, 0);
    ui.addLogEntry(`批量创建完成，共 ${tasks.length} 个任务`, 'success');
    
    this.monitorTasks();
  },

  async runPriorityDemo() {
    ui.addLogEntry('开始优先级测试 (高优先级任务应先执行)...', 'info');
    
    // Create tasks with different priorities
    const priorities = [1, 3, 5, 8, 10];
    const tasks = [];
    
    for (const priority of priorities) {
      try {
        const task = await api.createTask({
          type: 'priority.test',
          payload: { priority },
          priority
        });
        tasks.push({ id: task.id, priority });
        ui.addLogEntry(`优先级 ${priority} 任务创建: ${utils.truncateId(task.id)}`, 'info');
      } catch (err) {
        ui.addLogEntry(`优先级 ${priority} 任务创建失败`, 'error');
      }
    }
    
    state.demo.taskIds = tasks.map(t => t.id);
    ui.updateDemoProgress(tasks.length, 0, 0);
    ui.addLogEntry('优先级任务创建完成', 'success');
    
    this.monitorTasks();
  },

  async runRetryDemo() {
    ui.addLogEntry('开始重试机制演示...', 'info');
    ui.addLogEntry('注意: 需要 Worker 支持处理失败任务', 'warning');
    
    try {
      const task = await api.createTask({
        type: 'failing.task',
        payload: { shouldFail: true },
        priority: 5,
        maxRetries: 3
      });
      
      state.demo.taskIds = [task.id];
      ui.updateDemoProgress(1, 0, 0);
      ui.addLogEntry(`失败测试任务创建: ${utils.truncateId(task.id)}`, 'info');
      ui.addLogEntry('观察任务状态变化: pending → running → failed → retrying', 'info');
      
      this.monitorTasks();
    } catch (err) {
      ui.addLogEntry(`任务创建失败: ${err.message}`, 'error');
    }
  },

  async monitorTasks() {
    const checkInterval = setInterval(async () => {
      let allCompleted = true;
      let completed = 0;
      let failed = 0;
      
      for (const taskId of state.demo.taskIds) {
        try {
          const data = await api.getTask(taskId);
          const task = data.task || data;
          
          if (task.status === 'completed') {
            completed++;
          } else if (task.status === 'failed') {
            failed++;
          } else {
            allCompleted = false;
          }
        } catch (err) {
          console.error('Failed to check task:', err);
        }
      }
      
      state.demo.completed = completed;
      state.demo.failed = failed;
      ui.updateDemoProgress(state.demo.taskIds.length, completed, failed);
      
      if (completed + failed > 0 && completed + failed !== state.demo.completed + state.demo.failed) {
        ui.addLogEntry(`进度更新: ${completed} 完成, ${failed} 失败`, 'info');
      }
      
      if (allCompleted || (completed + failed === state.demo.taskIds.length)) {
        clearInterval(checkInterval);
        ui.addLogEntry('演示完成!', 'success');
      }
    }, 1000);
    
    // Stop monitoring after 60 seconds
    setTimeout(() => {
      clearInterval(checkInterval);
    }, 60000);
  }
};

// ===== Initialization =====
document.addEventListener('DOMContentLoaded', () => {
  ui.init();
  dataManager.init();
});

// Export for global access
window.taskManager = taskManager;
