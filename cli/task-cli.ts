#!/usr/bin/env node
/**
 * Task CLI - Command line tool for task management
 * 
 * Usage:
 *   task-cli create --type email.send --payload '{"to":"user@test.com"}'
 *   task-cli get <task-id>
 *   task-cli list --status pending
 *   task-cli cancel <task-id>
 *   task-cli stats
 */

import { program } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import fetch from 'node-fetch';

const API_URL = process.env.TASK_API_URL || 'http://localhost:3002';

// Helper to make API calls
async function api(path, options = {}) {
  const url = `${API_URL}${path}`;
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Unknown error' }));
    throw new Error(error.error || `HTTP ${response.status}`);
  }

  return response.json();
}

// Format task for display
function formatTask(task, runs = []) {
  const statusColors = {
    pending: chalk.yellow,
    running: chalk.blue,
    completed: chalk.green,
    failed: chalk.red,
    cancelled: chalk.gray,
  };

  const colorize = statusColors[task.status] || chalk.white;
  
  console.log(chalk.bold('\n📋 Task Details\n'));
  console.log(`  ID:        ${chalk.cyan(task.id)}`);
  console.log(`  Type:      ${chalk.white(task.type)}`);
  console.log(`  Status:    ${colorize(task.status.toUpperCase())}`);
  console.log(`  Priority:  ${task.priority}`);
  console.log(`  Retries:   ${task.max_retries}`);
  console.log(`  Timeout:   ${task.timeout_seconds}s`);
  console.log(`  Created:   ${new Date(task.created_at).toLocaleString()}`);
  console.log(`  Updated:   ${new Date(task.updated_at).toLocaleString()}`);
  
  if (task.idempotency_key) {
    console.log(`  Idempotency: ${task.idempotency_key}`);
  }

  console.log(chalk.bold('\n  Payload:'));
  console.log(chalk.gray(JSON.stringify(task.payload, null, 4).split('\n').map(l => '    ' + l).join('\n')));

  if (runs.length > 0) {
    console.log(chalk.bold('\n  Execution History:\n'));
    runs.forEach((run, i) => {
      const runColor = run.status === 'completed' ? chalk.green : chalk.red;
      console.log(`    Attempt #${run.attempt}:`);
      console.log(`      Worker:    ${run.worker_id}`);
      console.log(`      Status:    ${runColor(run.status)}`);
      console.log(`      Duration:  ${run.duration_ms}ms`);
      console.log(`      Started:   ${new Date(run.started_at).toLocaleString()}`);
      
      if (run.output) {
        console.log(`      Output:    ${chalk.gray(JSON.stringify(run.output))}`);
      }
      if (run.error) {
        console.log(`      Error:     ${chalk.red(JSON.stringify(run.error))}`);
      }
      console.log();
    });
  }
}

// CLI Program
program
  .name('task-cli')
  .description('Task Orchestrator CLI')
  .version('1.0.0');

// Create task
program
  .command('create')
  .description('Create a new task')
  .requiredOption('-t, --type <type>', 'Task type')
  .requiredOption('-p, --payload <payload>', 'Task payload (JSON)')
  .option('--priority <n>', 'Task priority (1-10)', '5')
  .option('--retries <n>', 'Max retries', '3')
  .option('--timeout <n>', 'Timeout in seconds', '300')
  .option('--idempotency-key <key>', 'Idempotency key')
  .option('--schedule <iso>', 'Schedule for future (ISO 8601)')
  .option('--wait', 'Wait for task completion')
  .action(async (options) => {
    const spinner = ora('Creating task...').start();
    
    try {
      const payload = JSON.parse(options.payload);
      
      const taskData = {
        type: options.type,
        payload,
        priority: parseInt(options.priority),
        maxRetries: parseInt(options.retries),
        timeoutSeconds: parseInt(options.timeout),
      };

      if (options.idempotencyKey) {
        taskData.idempotencyKey = options.idempotencyKey;
      }

      if (options.schedule) {
        taskData.scheduledAt = options.schedule;
      }

      const task = await api('/tasks', {
        method: 'POST',
        body: JSON.stringify(taskData),
      });

      spinner.succeed(`Task created: ${chalk.cyan(task.id)}`);
      
      if (options.wait) {
        const waitSpinner = ora('Waiting for completion...').start();
        let result;
        
        while (true) {
          await new Promise(r => setTimeout(r, 1000));
          result = await api(`/tasks/${task.id}`);
          
          if (result.task.status === 'completed') {
            waitSpinner.succeed('Task completed!');
            formatTask(result.task, result.runs);
            break;
          } else if (result.task.status === 'failed') {
            waitSpinner.fail('Task failed!');
            formatTask(result.task, result.runs);
            process.exit(1);
          }
        }
      } else {
        console.log(chalk.gray(`\nView task: task-cli get ${task.id}`));
      }
    } catch (error) {
      spinner.fail(`Failed: ${error.message}`);
      process.exit(1);
    }
  });

// Get task
program
  .command('get <id>')
  .description('Get task details')
  .action(async (id) => {
    const spinner = ora('Fetching task...').start();
    
    try {
      const result = await api(`/tasks/${id}`);
      spinner.stop();
      formatTask(result.task, result.runs);
    } catch (error) {
      spinner.fail(`Failed: ${error.message}`);
      process.exit(1);
    }
  });

// List tasks
program
  .command('list')
  .description('List tasks')
  .option('-s, --status <status>', 'Filter by status')
  .option('-t, --type <type>', 'Filter by type')
  .option('-l, --limit <n>', 'Limit results', '20')
  .action(async (options) => {
    const spinner = ora('Fetching tasks...').start();
    
    try {
      const params = new URLSearchParams();
      if (options.status) params.append('status', options.status);
      if (options.type) params.append('type', options.type);
      params.append('limit', options.limit);
      
      const tasks = await api(`/tasks?${params}`);
      spinner.stop();

      if (tasks.length === 0) {
        console.log(chalk.yellow('No tasks found.'));
        return;
      }

      console.log(chalk.bold(`\n📋 Tasks (${tasks.length} found)\n`));
      console.log(
        chalk.gray(
          'ID'.padEnd(12) + 
          'Type'.padEnd(25) + 
          'Status'.padEnd(12) + 
          'Priority'.padEnd(10) + 
          'Created'
        )
      );
      console.log(chalk.gray('-'.repeat(90)));

      const statusColors = {
        pending: chalk.yellow,
        running: chalk.blue,
        completed: chalk.green,
        failed: chalk.red,
        cancelled: chalk.gray,
      };

      tasks.forEach(task => {
        const colorize = statusColors[task.status] || chalk.white;
        console.log(
          task.id.slice(0, 10).padEnd(12) +
          task.type.slice(0, 23).padEnd(25) +
          colorize(task.status.padEnd(12)) +
          String(task.priority).padEnd(10) +
          new Date(task.created_at).toLocaleString()
        );
      });
      console.log();
    } catch (error) {
      spinner.fail(`Failed: ${error.message}`);
      process.exit(1);
    }
  });

// Cancel task
program
  .command('cancel <id>')
  .description('Cancel a pending task')
  .action(async (id) => {
    const spinner = ora('Cancelling task...').start();
    
    try {
      await api(`/tasks/${id}/cancel`, { method: 'POST' });
      spinner.succeed('Task cancelled successfully');
    } catch (error) {
      spinner.fail(`Failed: ${error.message}`);
      process.exit(1);
    }
  });

// Get stats
program
  .command('stats')
  .description('Show system statistics')
  .action(async () => {
    const spinner = ora('Fetching stats...').start();
    
    try {
      const stats = await api('/admin/stats');
      spinner.stop();

      console.log(chalk.bold('\n📊 System Statistics\n'));
      
      console.log(chalk.bold('Tasks:'));
      console.log(`  Pending:   ${chalk.yellow(stats.tasks.byStatus.pending || 0)}`);
      console.log(`  Running:   ${chalk.blue(stats.tasks.byStatus.running || 0)}`);
      console.log(`  Completed: ${chalk.green(stats.tasks.byStatus.completed || 0)}`);
      console.log(`  Failed:    ${chalk.red(stats.tasks.byStatus.failed || 0)}`);
      console.log(`  Total:     ${stats.tasks.total}`);
      
      console.log(chalk.bold('\nRuns (Last Hour):'));
      console.log(`  Total:       ${stats.runs.totalLastHour}`);
      console.log(`  Completed:   ${stats.runs.completed}`);
      console.log(`  Failed:      ${stats.runs.failed}`);
      console.log(`  Success Rate: ${(stats.runs.successRate * 100).toFixed(1)}%`);
      console.log(`  Avg Duration: ${stats.runs.avgDurationMs}ms`);
      
      console.log(chalk.bold('\nWorkers:'));
      console.log(`  Active:   ${chalk.green(stats.workers.active)}`);
      console.log(`  Draining: ${chalk.yellow(stats.workers.draining)}`);
      console.log(`  Stale:    ${chalk.red(stats.workers.stale)}`);
      
      console.log(chalk.bold('\nThroughput:'));
      console.log(`  Per Minute:  ${stats.throughput.perMinute}`);
      console.log(`  Per 5 Min:   ${stats.throughput.per5Minutes.toFixed(1)}`);
      console.log(`  Per Hour:    ${stats.throughput.perHour.toFixed(1)}`);
      
      console.log(chalk.bold('\nLatency (Last Hour):'));
      console.log(`  P50: ${stats.latency.p50}ms`);
      console.log(`  P95: ${stats.latency.p95}ms`);
      console.log(`  P99: ${stats.latency.p99}ms`);
      
      console.log();
    } catch (error) {
      spinner.fail(`Failed: ${error.message}`);
      process.exit(1);
    }
  });

// Watch mode
program
  .command('watch')
  .description('Watch tasks in real-time')
  .option('-s, --status <status>', 'Filter by status')
  .action(async (options) => {
    console.log(chalk.bold('\n👀 Watching tasks (Ctrl+C to exit)\n'));
    
    const statusFilter = options.status;
    let lastTasks = new Set();
    
    while (true) {
      try {
        const params = new URLSearchParams();
        if (statusFilter) params.append('status', statusFilter);
        params.append('limit', '50');
        
        const tasks = await api(`/tasks?${params}`);
        
        // Clear screen
        console.clear();
        console.log(chalk.bold(`\n👀 Watching tasks${statusFilter ? ` (${statusFilter})` : ''} - ${new Date().toLocaleString()}\n`));
        
        if (tasks.length === 0) {
          console.log(chalk.yellow('No tasks found.'));
        } else {
          console.log(
            chalk.gray(
              'ID'.padEnd(12) + 
              'Type'.padEnd(25) + 
              'Status'.padEnd(12) + 
              'Priority'.padEnd(10) + 
              'Created'
            )
          );
          console.log(chalk.gray('-'.repeat(90)));

          const statusColors = {
            pending: chalk.yellow,
            running: chalk.blue,
            completed: chalk.green,
            failed: chalk.red,
            cancelled: chalk.gray,
          };

          tasks.forEach(task => {
            const colorize = statusColors[task.status] || chalk.white;
            const isNew = !lastTasks.has(task.id);
            const prefix = isNew ? chalk.green('● ') : '  ';
            
            console.log(
              prefix +
              task.id.slice(0, 10).padEnd(12) +
              task.type.slice(0, 23).padEnd(25) +
              colorize(task.status.padEnd(12)) +
              String(task.priority).padEnd(10) +
              new Date(task.created_at).toLocaleString()
            );
            
            lastTasks.add(task.id);
          });
        }
        
        console.log(chalk.gray(`\nRefreshing in 3s... (Ctrl+C to exit)`));
        await new Promise(r => setTimeout(r, 3000));
      } catch (error) {
        console.error(chalk.red(`Error: ${error.message}`));
        await new Promise(r => setTimeout(r, 5000));
      }
    }
  });

program.parse();
