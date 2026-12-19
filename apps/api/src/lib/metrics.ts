/** Lightweight Prometheus-compatible in-process metrics registry (no native dependencies). */
class MetricsRegistry {
  private httpRequests = new Map<string, number>();
  private httpDurationSum = 0;
  private httpDurationCount = 0;
  private aiRequests = new Map<string, number>();
  private aiTokensTotal = 0;
  private aiCostUsdTotal = 0;
  private aiLatencyMsSum = 0;
  private aiLatencyCount = 0;
  private jobsProcessed = new Map<string, number>();
  private conflictsTotal = 0;

  incHttp(method: string, route: string, status: number, durationMs: number) {
    const key = `${method}|${route}|${status}`;
    this.httpRequests.set(key, (this.httpRequests.get(key) ?? 0) + 1);
    this.httpDurationSum += durationMs;
    this.httpDurationCount += 1;
  }

  incConflict() {
    this.conflictsTotal += 1;
  }

  incJob(jobType: string, outcome: 'completed' | 'retried' | 'dead' | 'deduped') {
    const key = `${jobType}|${outcome}`;
    this.jobsProcessed.set(key, (this.jobsProcessed.get(key) ?? 0) + 1);
  }

  recordAi(operation: string, status: string, tokens: number, costUsd: number, latencyMs: number) {
    const key = `${operation}|${status}`;
    this.aiRequests.set(key, (this.aiRequests.get(key) ?? 0) + 1);
    this.aiTokensTotal += tokens;
    this.aiCostUsdTotal += costUsd;
    this.aiLatencyMsSum += latencyMs;
    this.aiLatencyCount += 1;
  }

  toPrometheusText(): string {
    const lines: string[] = [
      '# HELP worksphere_http_requests_total Total HTTP requests handled',
      '# TYPE worksphere_http_requests_total counter',
    ];
    for (const [key, val] of this.httpRequests.entries()) {
      const [method, route, status] = key.split('|');
      lines.push(`worksphere_http_requests_total{method="${method}",route="${route}",status="${status}"} ${val}`);
    }
    lines.push(
      '# HELP worksphere_http_duration_ms_avg Average HTTP request duration in ms',
      '# TYPE worksphere_http_duration_ms_avg gauge',
      `worksphere_http_duration_ms_avg ${this.httpDurationCount ? (this.httpDurationSum / this.httpDurationCount).toFixed(2) : 0}`,
      '# HELP worksphere_task_conflicts_total Optimistic concurrency 409 conflicts prevented',
      '# TYPE worksphere_task_conflicts_total counter',
      `worksphere_task_conflicts_total ${this.conflictsTotal}`,
      '# HELP worksphere_ai_requests_total Total AI requests by operation and status',
      '# TYPE worksphere_ai_requests_total counter'
    );
    for (const [key, val] of this.aiRequests.entries()) {
      const [operation, status] = key.split('|');
      lines.push(`worksphere_ai_requests_total{operation="${operation}",status="${status}"} ${val}`);
    }
    lines.push(
      '# HELP worksphere_ai_tokens_total Total AI tokens consumed',
      '# TYPE worksphere_ai_tokens_total counter',
      `worksphere_ai_tokens_total ${this.aiTokensTotal}`,
      '# HELP worksphere_ai_cost_usd_total Estimated AI spend in USD',
      '# TYPE worksphere_ai_cost_usd_total counter',
      `worksphere_ai_cost_usd_total ${this.aiCostUsdTotal.toFixed(6)}`,
      '# HELP worksphere_ai_latency_ms_avg Average AI latency in ms',
      '# TYPE worksphere_ai_latency_ms_avg gauge',
      `worksphere_ai_latency_ms_avg ${this.aiLatencyCount ? (this.aiLatencyMsSum / this.aiLatencyCount).toFixed(2) : 0}`,
      '# HELP worksphere_jobs_total Background jobs by type and outcome',
      '# TYPE worksphere_jobs_total counter'
    );
    for (const [key, val] of this.jobsProcessed.entries()) {
      const [jobType, outcome] = key.split('|');
      lines.push(`worksphere_jobs_total{job_type="${jobType}",outcome="${outcome}"} ${val}`);
    }
    return lines.join('\n') + '\n';
  }
}

export const metrics = new MetricsRegistry();
