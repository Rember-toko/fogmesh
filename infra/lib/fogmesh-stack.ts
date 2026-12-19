import * as path from "node:path";
import {
  Stack, StackProps, Duration, RemovalPolicy, CfnOutput, Aws,
  aws_dynamodb as ddb, aws_sqs as sqs, aws_s3 as s3, aws_s3_deployment as s3deploy,
  aws_cloudfront as cf, aws_cloudfront_origins as origins, aws_lambda as lambda, aws_lambda_nodejs as nodejs,
  aws_lambda_event_sources as les, aws_logs as logs, aws_iam as iam, aws_stepfunctions as sfn,
  aws_stepfunctions_tasks as tasks, aws_cloudwatch as cw, aws_scheduler as scheduler, aws_scheduler_targets as targets,
  aws_location as location, custom_resources as cr, aws_amplify as amplify,
} from "aws-cdk-lib";
import * as apigw from "aws-cdk-lib/aws-apigatewayv2";
import * as apigwInt from "aws-cdk-lib/aws-apigatewayv2-integrations";
import { Construct } from "constructs";

const ROOT = path.join(__dirname, "..", "..");
const HANDLERS = path.join(ROOT, "backend", "src", "handlers");

export class FogMeshStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    // ---------------- Data ----------------
    const table = new ddb.Table(this, "Table", {
      tableName: "FogMesh",
      partitionKey: { name: "pk", type: ddb.AttributeType.STRING },
      sortKey: { name: "sk", type: ddb.AttributeType.STRING },
      billingMode: ddb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: "ttl",
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const dlq = new sqs.Queue(this, "ObservationsDLQ", { retentionPeriod: Duration.days(4) });
    const queue = new sqs.Queue(this, "ObservationsQueue", {
      visibilityTimeout: Duration.seconds(60),
      retentionPeriod: Duration.hours(6),
      deadLetterQueue: { queue: dlq, maxReceiveCount: 5 },
    });

    const site = new s3.Bucket(this, "SiteBucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
      lifecycleRules: [{ prefix: "results/", expiration: Duration.days(14) }],
      // Large files (ONNX models, sample clips) are served by signed redirect; the browser fetches them cross-origin.
      cors: [{ allowedMethods: [s3.HttpMethods.GET, s3.HttpMethods.HEAD], allowedOrigins: ["*"], allowedHeaders: ["*"], maxAge: 3600 }],
    });

    // ---------------- Compute ----------------
    const fn = (name: string, file: string, handler: string, opts: Partial<nodejs.NodejsFunctionProps> = {}) =>
      new nodejs.NodejsFunction(this, name, {
        entry: path.join(HANDLERS, file),
        handler,
        runtime: lambda.Runtime.NODEJS_22_X,
        architecture: lambda.Architecture.ARM_64,
        memorySize: 512,
        timeout: Duration.seconds(10),
        tracing: lambda.Tracing.ACTIVE,
        projectRoot: ROOT,
        depsLockFilePath: path.join(ROOT, "package-lock.json"),
        bundling: { minify: true, sourceMap: true, target: "node22", externalModules: ["@aws-sdk/*"] },
        logGroup: new logs.LogGroup(this, `${name}Logs`, { retention: logs.RetentionDays.ONE_WEEK, removalPolicy: RemovalPolicy.DESTROY }),
        environment: {
          TABLE_NAME: table.tableName,
          QUEUE_URL: queue.queueUrl,
          NODE_OPTIONS: "--enable-source-maps",
          POWERTOOLS_LOG_LEVEL: "INFO",
        },
        ...opts,
      });

    const fuseFn = fn("FuseFn", "fuse.ts", "handler", { timeout: Duration.seconds(30) });
    fuseFn.addEventSource(new les.SqsEventSource(queue, {
      batchSize: 25, maxBatchingWindow: Duration.seconds(1), reportBatchItemFailures: true, maxConcurrency: 2,
    }));
    table.grantReadWriteData(fuseFn);

    const feedsFn = fn("FeedsFn", "feeds.ts", "handler", { timeout: Duration.seconds(90) });
    table.grantReadWriteData(feedsFn);

    const schedulerGroup = new scheduler.ScheduleGroup(this, "Schedules", { scheduleGroupName: "fogmesh", removalPolicy: RemovalPolicy.DESTROY });
    new scheduler.Schedule(this, "FeedsEvery15Min", {
      schedule: scheduler.ScheduleExpression.rate(Duration.minutes(30)), // Open-Meteo updates hourly; 56 points x 2 APIs stays well inside its free quota
      target: new targets.LambdaInvoke(feedsFn, { retryAttempts: 2 }),
      scheduleGroup: schedulerGroup,
      description: "Pull Open-Meteo weather + air quality for the corridor sample points",
    });

    const demoFn = fn("DemoFn", "demo.ts", "handler", { timeout: Duration.seconds(200) });
    table.grantReadWriteData(demoFn);
    queue.grantSendMessages(demoFn);

    // Scenario engine: Step Functions Map over (seed x fleet size)
    const workerFn = fn("ScenarioWorkerFn", "scenario.ts", "worker", { memorySize: 1024, timeout: Duration.seconds(60), environment: { TABLE_NAME: table.tableName, RESULTS_BUCKET: site.bucketName } });
    const aggFn = fn("ScenarioAggregateFn", "scenario.ts", "aggregateRuns", { timeout: Duration.seconds(30), environment: { TABLE_NAME: table.tableName, RESULTS_BUCKET: site.bucketName } });
    const failFn = fn("ScenarioFailedFn", "scenario.ts", "markFailed", { environment: { TABLE_NAME: table.tableName, RESULTS_BUCKET: site.bucketName } });
    site.grantPut(workerFn, "results/*");
    site.grantPut(aggFn, "results/*");
    table.grantReadWriteData(aggFn);
    table.grantReadWriteData(failFn);

    const runOne = new tasks.LambdaInvoke(this, "RunSeed", { lambdaFunction: workerFn, payloadResponseOnly: true })
      .addRetry({ errors: ["States.ALL"], maxAttempts: 2, interval: Duration.seconds(2), backoffRate: 2 });
    const fanOut = new sfn.Map(this, "ForEachSeedAndFleet", {
      itemsPath: sfn.JsonPath.stringAt("$.items"),
      maxConcurrency: 3, // new accounts get 10 concurrent Lambdas in total; leave room for the API + site
      resultPath: "$.results",
    });
    fanOut.itemProcessor(runOne);
    const aggregate = new tasks.LambdaInvoke(this, "Aggregate", {
      lambdaFunction: aggFn, payloadResponseOnly: true,
      payload: sfn.TaskInput.fromObject({ scenarioId: sfn.JsonPath.stringAt("$.scenarioId"), results: sfn.JsonPath.objectAt("$.results") }),
    });
    const markFailed = new tasks.LambdaInvoke(this, "MarkFailed", {
      lambdaFunction: failFn, payloadResponseOnly: true,
      payload: sfn.TaskInput.fromObject({ scenarioId: sfn.JsonPath.stringAt("$.scenarioId"), error: sfn.JsonPath.objectAt("$.error") }),
    });
    const body = fanOut.next(aggregate);
    const machine = new sfn.StateMachine(this, "ScenarioMachine", {
      stateMachineName: "fogmesh-scenarios",
      definitionBody: sfn.DefinitionBody.fromChainable(
        new sfn.Parallel(this, "Run", { outputPath: "$[0]" }).branch(body).addCatch(markFailed, { resultPath: "$.error" }),
      ),
      timeout: Duration.minutes(15),
      tracingEnabled: true,
    });

    const apiFn = fn("ApiFn", "api.ts", "handler", {
      environment: {
        TABLE_NAME: table.tableName, QUEUE_URL: queue.queueUrl, STATE_MACHINE_ARN: machine.stateMachineArn,
        DEMO_FUNCTION: demoFn.functionName, NODE_OPTIONS: "--enable-source-maps",
      },
    });
    table.grantReadWriteData(apiFn);
    // Plain-language advisory: Claude Haiku on Amazon Bedrock through the India-only inference profile.
    const advisoryProfile = "in.anthropic.claude-haiku-5-5";
    apiFn.addEnvironment("ADVISORY_MODEL_ID", advisoryProfile);
    apiFn.addEnvironment("API_GZIP", "on");
    apiFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ["bedrock:InvokeModel"],
      resources: [
        `arn:aws:bedrock:${Aws.REGION}:${Aws.ACCOUNT_ID}:inference-profile/${advisoryProfile}`,
        "arn:aws:bedrock:*::foundation-model/anthropic.claude-haiku-5-5*",
      ],
    }));
    queue.grantSendMessages(apiFn);
    queue.grant(apiFn, "sqs:GetQueueAttributes");
    machine.grantStartExecution(apiFn);
    demoFn.grantInvoke(apiFn);

    // ---------------- API ----------------
    const httpApi = new apigw.HttpApi(this, "HttpApi", { apiName: "fogmesh-api", createDefaultStage: true });
    httpApi.addRoutes({ path: "/api/{proxy+}", methods: [apigw.HttpMethod.ANY], integration: new apigwInt.HttpLambdaIntegration("ApiInt", apiFn) });
    const stage = httpApi.defaultStage!.node.defaultChild as apigw.CfnStage;
    stage.defaultRouteSettings = { throttlingRateLimit: 50, throttlingBurstLimit: 100, detailedMetricsEnabled: true };

    // ---------------- Edge ----------------
    // Default: API Gateway is the HTTPS front door for everything. /api/* goes to the API Lambda, every other
    // path to a small static-file Lambda that reads the private S3 bucket (same origin, no CORS).
    // With `-c edge=cloudfront` (accounts where CloudFront is enabled) a CloudFront distribution sits in front instead.
    const useCloudFront = this.node.tryGetContext("edge") === "cloudfront";
    const staticFn = fn("StaticFn", "static.ts", "handler", { memorySize: 256, environment: { SITE_BUCKET: site.bucketName, NODE_OPTIONS: "--enable-source-maps" } });
    site.grantRead(staticFn);
    httpApi.addRoutes({ path: "/", methods: [apigw.HttpMethod.GET, apigw.HttpMethod.HEAD], integration: new apigwInt.HttpLambdaIntegration("StaticRootInt", staticFn) });
    httpApi.addRoutes({ path: "/{proxy+}", methods: [apigw.HttpMethod.GET, apigw.HttpMethod.HEAD], integration: new apigwInt.HttpLambdaIntegration("StaticInt", staticFn) });

    let dist: cf.Distribution | undefined;
    if (useCloudFront) {
      const s3Origin = origins.S3BucketOrigin.withOriginAccessControl(site);
      const apiOrigin = new origins.HttpOrigin(`${httpApi.apiId}.execute-api.${Aws.REGION}.amazonaws.com`, { protocolPolicy: cf.OriginProtocolPolicy.HTTPS_ONLY });
      const apiCache = new cf.CachePolicy(this, "ApiCache", {
        cachePolicyName: "fogmesh-api-short",
        minTtl: Duration.seconds(0), defaultTtl: Duration.seconds(0), maxTtl: Duration.seconds(10),
        queryStringBehavior: cf.CacheQueryStringBehavior.all(),
        enableAcceptEncodingGzip: true, enableAcceptEncodingBrotli: true,
      });
      dist = new cf.Distribution(this, "Site", {
        comment: "FogMesh",
        defaultRootObject: "index.html",
        defaultBehavior: { origin: s3Origin, viewerProtocolPolicy: cf.ViewerProtocolPolicy.REDIRECT_TO_HTTPS, compress: true },
        additionalBehaviors: {
          "/api/*": {
            origin: apiOrigin,
            viewerProtocolPolicy: cf.ViewerProtocolPolicy.HTTPS_ONLY,
            allowedMethods: cf.AllowedMethods.ALLOW_ALL,
            cachePolicy: apiCache,
            originRequestPolicy: cf.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
            compress: true,
          },
          "/results/*": { origin: s3Origin, viewerProtocolPolicy: cf.ViewerProtocolPolicy.REDIRECT_TO_HTTPS, compress: true },
        },
        errorResponses: [
          { httpStatus: 403, responseHttpStatus: 200, responsePagePath: "/index.html", ttl: Duration.seconds(0) },
          { httpStatus: 404, responseHttpStatus: 200, responsePagePath: "/index.html", ttl: Duration.seconds(0) },
        ],
        priceClass: cf.PriceClass.PRICE_CLASS_200,
      });
    }
    const apiHost = `${httpApi.apiId}.execute-api.${Aws.REGION}.amazonaws.com`;

    // ---------------- Frontend: AWS Amplify Hosting (manual deploys of web/dist, see scripts/deploy.sh) ----------------
    // Amplify serves the static app; /api and /results are reverse-proxied to API Gateway, so the app stays one origin.
    const amp = new amplify.CfnApp(this, "WebApp", {
      name: "fogmesh",
      description: "FogMesh web app (fog and smog digital twin)",
      platform: "WEB",
      customRules: [
        { source: "/api/<*>", target: `https://${apiHost}/api/<*>`, status: "200" },
        { source: "/results/<*>", target: `https://${apiHost}/results/<*>`, status: "200" },
        { source: "</^[^.]+$|\\.(?!(css|gif|ico|jpg|jpeg|js|png|txt|svg|woff|woff2|ttf|map|json|onnx|mp4|webm|wasm|webmanifest)$)([^.]+$)/>", target: "/index.html", status: "200" },
      ],
      customHeaders: [
        "customHeaders:",
        "  - pattern: '**'",
        "    headers:",
        "      - key: Cross-Origin-Opener-Policy",
        "        value: same-origin",
        "      - key: Cross-Origin-Embedder-Policy",
        "        value: require-corp",
        "      - key: X-Content-Type-Options",
        "        value: nosniff",
        "  - pattern: 'models/**'",
        "    headers:",
        "      - key: Cache-Control",
        "        value: public, max-age=86400",
        "  - pattern: 'samples/**'",
        "    headers:",
        "      - key: Cache-Control",
        "        value: public, max-age=86400",
        "",
      ].join("\n"),
    });
    const branch = new amplify.CfnBranch(this, "WebMain", { appId: amp.attrAppId, branchName: "main", stage: "PRODUCTION", enableAutoBuild: false });
    const amplifyHost = `${branch.branchName}.${amp.attrDefaultDomain}`;
    const siteHost = dist ? dist.distributionDomainName : amplifyHost;

    // ---------------- Maps: Amazon Location Service API key (tiles only, locked to our domain) ----------------
    // The original key stays exactly as first deployed: Amazon Location refuses to narrow or change a key that was
    // used in the last 7 days (even with ForceUpdate via CloudFormation). The app now uses MapsKeyV2, which adds Amplify.
    new location.CfnAPIKey(this, "MapsKey", {
      keyName: "fogmesh-maps",
      description: "Map tiles for the FogMesh web app",
      noExpiry: true,
      restrictions: {
        allowActions: ["geo-maps:GetTile", "geo-maps:GetStaticMap"],
        allowResources: [`arn:aws:geo-maps:${Aws.REGION}::provider/default`],
        allowReferers: [`https://${apiHost}/*`, "http://localhost:5173/*", "http://127.0.0.1:5173/*"],
      },
    });
    const mapKey = new location.CfnAPIKey(this, "MapsKeyV2", {
      keyName: "fogmesh-maps-v2",
      description: "Map tiles for the FogMesh web app (Amplify, API Gateway, local dev)",
      noExpiry: true,
      restrictions: {
        allowActions: ["geo-maps:GetTile", "geo-maps:GetStaticMap"],
        allowResources: [`arn:aws:geo-maps:${Aws.REGION}::provider/default`],
        allowReferers: [...new Set([`https://${siteHost}/*`, `https://${amplifyHost}/*`, `https://${apiHost}/*`]), "http://localhost:5173/*", "http://127.0.0.1:5173/*"],
      },
    });
    const keyValue = new cr.AwsCustomResource(this, "MapsKeyValue", {
      onUpdate: {
        service: "Location", action: "describeKey", parameters: { KeyName: mapKey.keyName },
        physicalResourceId: cr.PhysicalResourceId.of(`fogmesh-maps-${Date.now()}`),
        outputPaths: ["Key"],
      },
      policy: cr.AwsCustomResourcePolicy.fromStatements([new iam.PolicyStatement({ actions: ["geo:DescribeKey"], resources: [mapKey.attrArn] })]),
      installLatestAwsSdk: false,
    });
    keyValue.node.addDependency(mapKey);

    new s3deploy.BucketDeployment(this, "DeployWeb", {
      destinationBucket: site,
      sources: [
        s3deploy.Source.asset(path.join(ROOT, "web", "dist")),
        s3deploy.Source.jsonData("config.json", {
          apiBase: "/api", region: Aws.REGION, mapKey: keyValue.getResponseField("Key"),
          mapStyle: "Monochrome", builtAt: new Date().toISOString(),
        }),
      ],
      exclude: ["results/*"],
      ...(dist ? { distribution: dist, distributionPaths: ["/*"] } : {}),
      memoryLimit: 512,
    });

    // ---------------- Observability ----------------
    const m = (metricName: string, service: string, statistic: string, label?: string) =>
      new cw.Metric({ namespace: "FogMesh", metricName, dimensionsMap: { service }, statistic, period: Duration.minutes(1), label });
    const apiMetric = (metricName: string, statistic: string, label: string) =>
      new cw.Metric({ namespace: "AWS/ApiGateway", metricName, dimensionsMap: { ApiId: httpApi.apiId }, statistic, period: Duration.minutes(1), label });

    // Alarms + dashboard need the CloudWatch API. On a brand-new account it can still be awaiting activation
    // (Logs works, CloudWatch returns OptInRequired); deploy.sh then passes `-c cloudwatch=off` and adds them later.
    if (this.node.tryGetContext("cloudwatch") !== "off") {
      const dlqAlarm = new cw.Alarm(this, "DlqNotEmpty", {
        metric: dlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(1) }), threshold: 0,
        comparisonOperator: cw.ComparisonOperator.GREATER_THAN_THRESHOLD, evaluationPeriods: 1, alarmName: "fogmesh-dlq-not-empty",
        treatMissingData: cw.TreatMissingData.NOT_BREACHING,
      });
      const api5xx = new cw.Alarm(this, "Api5xx", {
        metric: apiMetric("5xx", "Sum", "API 5xx"), threshold: 5, evaluationPeriods: 1, alarmName: "fogmesh-api-5xx",
        treatMissingData: cw.TreatMissingData.NOT_BREACHING,
      });
      const feedAlarm = new cw.Alarm(this, "FeedFailing", {
        metric: m("FeedFailure", "feeds", "Sum").with({ period: Duration.minutes(30) }), threshold: 1,
        comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD, evaluationPeriods: 1, alarmName: "fogmesh-feed-failing",
        treatMissingData: cw.TreatMissingData.NOT_BREACHING,
      });

      const dash = new cw.Dashboard(this, "Dashboard", { dashboardName: "FogMesh" });
      dash.addWidgets(
        new cw.GraphWidget({ title: "Ingest -> fused latency (ms)", left: [m("IngestToFusedMs", "fuse", "p50", "p50"), m("IngestToFusedMs", "fuse", "p95", "p95")], width: 8 }),
        new cw.GraphWidget({ title: "API latency (ms)", left: [apiMetric("Latency", "p50", "p50"), apiMetric("Latency", "p95", "p95")], width: 8 }),
        new cw.GraphWidget({ title: "Throughput (per min)", left: [m("ObservationsAccepted", "api", "Sum", "accepted"), m("ObservationsFused", "fuse", "Sum", "fused")], right: [apiMetric("Count", "Sum", "API requests")], width: 8 }),
      );
      dash.addWidgets(
        new cw.GraphWidget({ title: "Queue", left: [queue.metricApproximateNumberOfMessagesVisible({ label: "visible" }), queue.metricApproximateAgeOfOldestMessage({ label: "oldest (s)" })], right: [dlq.metricApproximateNumberOfMessagesVisible({ label: "DLQ" })], width: 8 }),
        new cw.GraphWidget({ title: "Lambda errors / throttles", left: [apiFn.metricErrors({ label: "api errors" }), fuseFn.metricErrors({ label: "fuse errors" }), fuseFn.metricThrottles({ label: "fuse throttles" })], width: 8 }),
        new cw.AlarmStatusWidget({ title: "Alarms", alarms: [dlqAlarm, api5xx, feedAlarm], width: 8 }),
      );
      dash.addWidgets(
        new cw.GraphWidget({ title: "Feeds + warnings", left: [m("FeedSuccess", "feeds", "Sum", "feed ok"), m("FeedFailure", "feeds", "Sum", "feed failed")], right: [m("WarningsIssued", "api", "Sum", "warnings")], width: 12 }),
        new cw.GraphWidget({ title: "Scenario runs", left: [machine.metricSucceeded({ label: "succeeded" }), machine.metricFailed({ label: "failed" })], right: [workerFn.metricDuration({ statistic: "p95", label: "worker p95 ms" })], width: 12 }),
      );

    }

    new CfnOutput(this, "SiteUrl", { value: `https://${siteHost}` });
    new CfnOutput(this, "ApiDirectUrl", { value: httpApi.apiEndpoint });
    new CfnOutput(this, "ApiGatewaySiteUrl", { value: `https://${apiHost}` }); // same app served by the static Lambda (fallback)
    new CfnOutput(this, "AmplifyAppId", { value: amp.attrAppId });
    new CfnOutput(this, "AmplifyBranch", { value: branch.branchName });
    if (this.node.tryGetContext("cloudwatch") !== "off") new CfnOutput(this, "DashboardUrl", { value: `https://${Aws.REGION}.console.aws.amazon.com/cloudwatch/home?region=${Aws.REGION}#dashboards:name=FogMesh` });
    new CfnOutput(this, "TableName", { value: table.tableName });
    new CfnOutput(this, "QueueUrl", { value: queue.queueUrl });
    new CfnOutput(this, "FeedsFunctionName", { value: feedsFn.functionName });
  }
}
