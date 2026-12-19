// Workers stand-in for @aws-lambda-powertools/logger (which needs console.Console). Structured JSON to Workers Logs.
export class Logger {
  constructor(private opts: { serviceName?: string } = {}) {}
  private log(level: string, message: string, extra?: unknown) {
    const line = JSON.stringify({ level, service: this.opts.serviceName, message, ...(extra && typeof extra === "object" ? extra : { extra }) });
    (level === "ERROR" ? console.error : level === "WARN" ? console.warn : console.log)(line);
  }
  debug(m: string, e?: unknown) { this.log("DEBUG", m, e); }
  info(m: string, e?: unknown) { this.log("INFO", m, e); }
  warn(m: string, e?: unknown) { this.log("WARN", m, e); }
  error(m: string, e?: unknown) { this.log("ERROR", m, e); }
}
