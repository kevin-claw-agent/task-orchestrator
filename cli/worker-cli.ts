#!/usr/bin/env node
/**
 * Worker CLI - Command line tool for worker management
 * 
 * Usage:
 *   worker-cli list
 *   worker-cli drain <worker-id>
 *   worker-cli shutdown
 *   worker-cli stats
 *   worker-cli dlq list
 *   worker-cli dlq retry <task-id>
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

// CLI Program
program
  .name('worker-cli')
  .description('Worker Management CLI')
  .version('1.0.0');

// List workers
program
  .command('list')
  .description('List all workers')
  .option('--all', 'Include inactive/stale workers')
  .action(async (options) => {
    const spinner = ora('Fetching workers...').start();
    
    try {
      const data = await api('/api/workers');
      spinner.stop();

      let workers = data.workers || [];
      
      if (!options.all) {
        workers = workers.filter(w => w.status === 'active');
      }

      if (workers.length === 0) {
        console.log(chalk.yellow('No workers found.'));
        return;
      }

      console.log(chalk.bold(`\n🔧 Workers (${workers.length} found)\n`));
      console.log(
        chalk.gray(
          'ID'.padEnd(25) + 
          'Hostname'.padEnd(20) + 
          'Status'.padEnd(12) + 
          'Types'.padEnd(30) + 
          'Last Heartbeat'
        )
      );
      console.log(chalk.gray('-'.repeat(120)));

      const statusColors = {
        active: chalk.green,
        draining: chalk.yellow,
        offline: chalk.red,
      };

      workers.forEach(worker => {
        const colorize = statusColors[worker.status] || chalk.white;
        const timeAgo = formatTimeAgo(new Date(worker.last_heartbeat));
        
        console.log(
          worker.id.slice(0, 23).padEnd(25) +
          (worker.hostname || 'unknown').slice(0, 18).padEnd(20) +
          colorize(worker.status.padEnd(12)) +
          (worker.types || []).join(', ').slice(0, 28).padEnd(30) +
          timeAgo
        );
      });
      console.log();
    } catch (error) {
      spinner.fail(`Failed: ${error.message}`);
      process.exit(1);
    }
  });

// Drain worker
program
  .command('drain <worker-id>')
  .description('Gracefully drain a worker')
  .action(async (workerId) => {
    const spinner = ora(`Draining worker ${workerId}...`).start();
    
    try {
      await api(`/admin/workers/${workerId}/drain`, { method: 'POST' });
      spinner.succeed(`Worker ${chalk.cyan(workerId)} set to draining mode`);
    } catch (error) {
      spinner.fail(`Failed: ${error.message}`);
      process.exit(1);
    }
  });

// Shutdown all workers
program
  .command('shutdown')
  .description('Gracefully shutdown all workers')
  .option('-t, --timeout <seconds>', 'Timeout in seconds', '60')
  .action(async (options) => {
    const timeout = parseInt(options.timeout);
    
    console.log(chalk.yellow(`\n⚠️  This will drain all workers and wait up to ${timeout}s for tasks to complete.\n`));
    
    const spinner = ora('Initiating graceful shutdown...').start();
    
    try {
      await api('/admin/workers/shutdown', {
        method: 'POST',
        body: JSON.stringify({ timeoutSeconds: timeout }),
      });
      
      spinner.succeed('Graceful shutdown initiated');
      console.log(chalk.gray(`\nWorkers are now in draining mode.`));
      console.log(chalk.gray(`New tasks will be queued but not processed until workers restart.`));
    } catch (error) {
      spinner.fail(`Failed: ${error.message}`);
      process.exit(1);
    }
  });

// Worker statistics
program
  .command('stats')
  .description('Show worker statistics')
  .action(async () => {
    const spinner = ora('Fetching stats...').start();
    
    try {
      const stats = await api('/admin/stats');
      spinner.stop();

      console.log(chalk.bold('\n🔧 Worker Statistics\n'));
      
      console.log(chalk.bold('Worker Status:'));
      console.log(`  Active:   ${chalk.green(stats.workers.active)}`);
      console.log(`  Draining: ${chalk.yellow(stats.workers.draining)}`);
      console.log(`  Stale:    ${chalk.red(stats.workers.stale)}`);
      
      console.log(chalk.bold('\nQueue Status:'));
      if (stats.queues && stats.queues.length > 0) {
        stats.queues.forEach(q => {
          console.log(`  ${q.type}:`);
          console.log(`    Pending:   ${chalk.yellow(q.pending)}`);
          console.log(`    Running:   ${chalk.blue(q.running)}`);
          console.log(`    Completed: ${chalk.green(q.completed)}`);
          console.log(`    Failed:    ${chalk.red(q.failed)}`);
        });
      }
      
      console.log(chalk.bold('\nThroughput:'));
      console.log(`  Per Minute:  ${stats.throughput.perMinute}`);
      console.log(`  Per 5 Min:   ${stats.throughput.per5Minutes.toFixed(1)}`);
      console.log(`  Per Hour:    ${stats.throughput.perHour.toFixed(1)}`);
      
      console.log();
    } catch (error) {
      spinner.fail(`Failed: ${error.message}`);
      process.exit(1);
    }
  });

// DLQ commands
program
  .command('dlq')
  .description('Dead Letter Queue management');

program
  .command('dlq:list')
  .alias('dlq list')
  .description('List DLQ items')
  .option('-l, --limit <n>', 'Limit results', '50')
  .action(async (options) => {
    const spinner = ora('Fetching DLQ items...').start();
    
    try {
      const data = await api(`/admin/dlq?limit=${options.limit}`);
      spinner.stop();

      if (data.items.length === 0) {
        console.log(chalk.green('✓ Dead Letter Queue is empty'));
        return;
      }

      console.log(chalk.bold(`\n💀 Dead Letter Queue (${data.items.length} items)\n`));
      console.log(chalk.gray(`Total: ${data.stats.total}, By Type:`, JSON.stringify(data.stats.byType)));
      console.log();
      
      console.log(
        chalk.gray(
          'Task ID'.padEnd(40) + 
          'Type'.padEnd(25) + 
          'Attempts'.padEnd(10) + 
          'Died At'
        )
      );
      console.log(chalk.gray('-'.repeat(100)));

      data.items.forEach(item => {
        console.log(
          item.taskId.padEnd(40) +
          item.type.slice(0, 23).padEnd(25) +
          String(item.attemptCount).padEnd(10) +
          new Date(item.diedAt).toLocaleString()
        );
      });
      console.log();
    } catch (error) {
      spinner.fail(`Failed: ${error.message}`);
      process.exit(1);
    }
  });

program
  .command('dlq:retry <task-id>')
  .alias('dlq retry')
  .description('Retry a task from DLQ')
  .action(async (taskId) => {
    const spinner = ora(`Retrying task ${taskId}...`).start();
    
    try {
      await api(`/admin/dlq/${taskId}/retry`, { method: 'POST' });
      spinner.succeed(`Task ${chalk.cyan(taskId)} retried successfully`);
    } catch (error) {
      spinner.fail(`Failed: ${error.message}`);
      process.exit(1);
    }
  });

program
  .command('dlq:purge')
  .alias('dlq purge')
  .description('Purge old DLQ items')
  .option('--hours <n>', 'Purge items older than N hours', '24')
  .action(async (options) => {
    const spinner = ora('Purging DLQ items...').start();
    
    try {
      const result = await api(`/admin/dlq?olderThanHours=${options.hours}`, { method: 'DELETE' });
      spinner.succeed(`Purged ${result.purged} items older than ${options.hours} hours`);
    } catch (error) {
      spinner.fail(`Failed: ${error.message}`);
      process.exit(1);
    }
  });

// Queue management
program
  .command('queue:pause')
  .alias('queue pause')
  .description('Pause queue processing')
  .option('-q, --queue <name>', 'Queue name', 'tasks')
  .option('-r, --reason <reason>', 'Reason for pausing')
  .action(async (options) => {
    const spinner = ora(`Pausing queue ${options.queue}...`).start();
    
    try {
      await api('/admin/queues/pause', {
        method: 'POST',
        body: JSON.stringify({ queueName: options.queue, reason: options.reason }),
      });
      spinner.succeed(`Queue ${chalk.cyan(options.queue)} paused`);
    } catch (error) {
      spinner.fail(`Failed: ${error.message}`);
      process.exit(1);
    }
  });

program
  .command('queue:resume')
  .alias('queue resume')
  .description('Resume queue processing')
  .option('-q, --queue <name>', 'Queue name', 'tasks')
  .action(async (options) => {
    const spinner = ora(`Resuming queue ${options.queue}...`).start();
    
    try {
      await api('/admin/queues/resume', {
        method: 'POST',
        body: JSON.stringify({ queueName: options.queue }),
      });
      spinner.succeed(`Queue ${chalk.cyan(options.queue)} resumed`);
    } catch (error) {
      spinner.fail(`Failed: ${error.message}`);
      process.exit(1);
    }
  });

program
  .command('queue:status')
  .alias('queue status')
  .description('Check queue status')
  .option('-q, --queue <name>', 'Queue name', 'tasks')
  .action(async (options) => {
    try {
      const status = await api(`/admin/queues/${options.queue}/status`);
      
      console.log(chalk.bold(`\n📋 Queue Status: ${options.queue}\n`));
      console.log(`Status: ${status.paused ? chalk.red('PAUSED') : chalk.green('ACTIVE')}`);
      console.log();
    } catch (error) {
      console.error(chalk.red(`Failed: ${error.message}`));
      process.exit(1);
    }
  });

// Task cleanup
program
  .command('cleanup:failed')
  .description('Clean up failed tasks')
  .option('--hours <n>', 'Delete tasks older than N hours', '24')
  .option('--batch-size <n>', 'Batch size', '1000')
  .action(async (options) => {
    const spinner = ora('Cleaning failed tasks...').start();
    
    try {
      const result = await api(`/admin/tasks/failed?olderThanHours=${options.hours}&batchSize=${options.batchSize}`, {
        method: 'DELETE',
      });
      spinner.succeed(`Cleaned ${result.cleaned} failed tasks`);
    } catch (error) {
      spinner.fail(`Failed: ${error.message}`);
      process.exit(1);
    }
  });

program
  .command('cleanup:completed')
  .description('Clean up completed tasks')
  .option('--days <n>', 'Delete tasks older than N days', '7')
  .option('--archive', 'Archive before deleting')
  .action(async (options) => {
    const hours = parseInt(options.days) * 24;
    const spinner = ora('Cleaning completed tasks...').start();
    
    try {
      const result = await api(`/admin/tasks/completed?olderThanHours=${hours}&archive=${options.archive || false}`, {
        method: 'DELETE',
      });
      spinner.succeed(`Cleaned ${result.cleaned} completed tasks${result.archived ? ' (archived)' : ''}`);
    } catch (error) {
      spinner.fail(`Failed: ${error.message}`);
      process.exit(1);
    }
  });

// Health check
program
  .command('health')
  .description('Check system health')
  .action(async () => {
    const spinner = ora('Checking health...').start();
    
    try {
      const health = await api('/admin/health');
      spinner.stop();

      console.log(chalk.bold('\n🏥 System Health\n'));
      console.log(`Overall: ${health.status === 'healthy' ? chalk.green('HEALTHY') : chalk.yellow(health.status.toUpperCase())}`);
      console.log();
      
      health.checks.forEach(check => {
        const icon = check.status === 'healthy' ? chalk.green('✓') : 
                     check.status === 'warning' ? chalk.yellow('⚠') : chalk.red('✗');
        console.log(`  ${icon} ${check.name}: ${check.status}`);
        if (check.count !== undefined) {
          console.log(`    Count: ${check.count}`);
        }
      });
      console.log();
    } catch (error) {
      spinner.fail(`Failed: ${error.message}`);
      process.exit(1);
    }
  });

// Helper functions
function formatTimeAgo(date) {
  const seconds = Math.floor((new Date() - date) / 1000);
  if (seconds < 60) return seconds + 's ago';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + 'm ago';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + 'h ago';
  return Math.floor(hours / 24) + 'd ago';
}

program.parse();
