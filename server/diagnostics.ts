// Store bounded numeric observations only. Exclude incognito runs and model payloads.
export type RunSample = {
  profile: string;
  model: string;
  scheduled: boolean;
  status: string;
  duration: number;
  queue: number;
  firstText?: number;
  sql: number;
  mcp: number;
  reports: number;
  toolErrors: number;
  requests: number;
  context?: number;
  speed?: number;
};
function p95(values: number[]) {
  return values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1] ?? null;
}
export class Diagnostics {
  private samples: RunSample[] = [];
  readonly since = new Date().toISOString();
  record(sample: RunSample) {
    this.samples.push(sample);
    if (this.samples.length > 500) this.samples.shift();
  }
  summary() {
    const groups = new Map<string, RunSample[]>();
    for (const sample of this.samples) {
      const key = JSON.stringify([sample.profile, sample.model]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(sample);
    }
    return {
      since: this.since,
      profiles: [...groups.values()].map((rows) => {
        const values = (key: 'firstText' | 'speed' | 'context') =>
          rows.flatMap((r) => (r[key] === undefined ? [] : [r[key]]));
        const sum = (key: 'requests' | 'sql' | 'mcp' | 'reports' | 'toolErrors') =>
          rows.reduce((n, r) => n + r[key], 0);
        const speeds = values('speed');
        return {
          profile: rows[0]!.profile,
          model: rows[0]!.model,
          runs: rows.length,
          scheduled: rows.filter((r) => r.scheduled).length,
          failed: rows.filter((r) => ['failed', 'interrupted'].includes(r.status)).length,
          stopped: rows.filter((r) => r.status === 'stopped').length,
          queue: p95(rows.map((r) => r.queue)),
          firstText: p95(values('firstText')),
          duration: p95(rows.map((r) => r.duration)),
          context: p95(values('context')),
          speed: speeds.length ? speeds.reduce((a, b) => a + b, 0) / speeds.length : null,
          requests: sum('requests'),
          sql: sum('sql'),
          mcp: sum('mcp'),
          reports: sum('reports'),
          toolErrors: sum('toolErrors'),
        };
      }),
    };
  }
}
