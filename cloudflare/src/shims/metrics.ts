// Workers stand-in for @aws-lambda-powertools/metrics: CloudWatch EMF has no meaning here, so metrics are counted
// in memory and logged once per flush (visible in Workers Logs).
export const MetricUnit = { Count: "Count", Milliseconds: "Milliseconds" } as const;
export class Metrics {
  private stored: Record<string, number> = {};
  constructor(private opts: { namespace?: string; serviceName?: string } = {}) {}
  addMetric(name: string, _unit: string, value: number) { this.stored[name] = (this.stored[name] ?? 0) + value; }
  hasStoredMetrics() { return Object.keys(this.stored).length > 0; }
  publishStoredMetrics() { console.log(JSON.stringify({ metrics: this.stored, service: this.opts.serviceName })); this.stored = {}; }
}
