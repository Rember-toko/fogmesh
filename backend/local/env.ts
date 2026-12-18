// Environment for local mode, set before any handler module is evaluated.
process.env.POWERTOOLS_METRICS_DISABLED ??= "true";
process.env.POWERTOOLS_LOG_LEVEL ??= "WARN";
process.env.AWS_REGION ??= "local";
process.env.QUEUE_URL ??= "local-queue";
process.env.STATE_MACHINE_ARN ??= "local-sfn";
process.env.DEMO_FUNCTION ??= "local-demo";
process.env.RESULTS_BUCKET ??= "local-bucket";
