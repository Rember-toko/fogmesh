// Cloudflare backup has no AWS credentials, so Bedrock is never reachable here: the advisory falls back to its
// rule-based text (labelled "Rule-based summary" in the UI). This stub keeps the AWS SDK out of the Worker bundle.
export class ConverseCommand { constructor(public input: unknown) {} }
export class BedrockRuntimeClient {
  constructor(_cfg?: unknown) {}
  async send(_cmd: unknown): Promise<never> { throw new Error("Bedrock is not available on the Cloudflare backup"); }
}
