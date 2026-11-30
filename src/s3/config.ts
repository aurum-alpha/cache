import * as core from "@actions/core";

// The S3 store this action uses instead of GitHub's cache service, read from
// the runner's environment. The runner controller sets these on a runner only
// while the store answers its health check, so their presence is the switch:
// all four required ones set means the store, none set means GitHub's cache.
//
// The credential has its own names rather than AWS_ACCESS_KEY_ID and friends,
// so a job that configures AWS credentials for its own work neither breaks the
// cache nor has its credentials sent to the cache.
export const Env = {
    Endpoint: "GHR_ACTIONS_CACHE_ENDPOINT",
    Bucket: "GHR_ACTIONS_CACHE_BUCKET",
    AccessKeyId: "GHR_ACTIONS_CACHE_ACCESS_KEY_ID",
    SecretAccessKey: "GHR_ACTIONS_CACHE_SECRET_ACCESS_KEY",
    // Optional. Garage's default region name; any value works for a store
    // that ignores it.
    Region: "GHR_ACTIONS_CACHE_REGION"
} as const;

const required = [
    Env.Endpoint,
    Env.Bucket,
    Env.AccessKeyId,
    Env.SecretAccessKey
] as const;

export interface S3Config {
    endpoint: string;
    bucket: string;
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
}

function read(name: string): string {
    return (process.env[name] ?? "").trim();
}

let warnedPartial = false;

/**
 * The store's settings, or undefined when the runner names no store.
 *
 * A runner that sets some of the required variables but not all is
 * misconfigured. It falls back to GitHub's cache, as with none set, and says
 * which are missing once per run rather than failing the step.
 */
export function getS3Config(): S3Config | undefined {
    const missing = required.filter(name => read(name) === "");
    if (missing.length === required.length) {
        return undefined;
    }
    if (missing.length > 0) {
        if (!warnedPartial) {
            core.warning(
                `S3 cache is partly configured (missing ${missing.join(
                    ", "
                )}); using GitHub's cache instead.`
            );
            warnedPartial = true;
        }
        return undefined;
    }
    return {
        endpoint: read(Env.Endpoint),
        bucket: read(Env.Bucket),
        region: read(Env.Region) || "garage",
        accessKeyId: read(Env.AccessKeyId),
        secretAccessKey: read(Env.SecretAccessKey)
    };
}

/** For tests: forget that the partial-configuration warning was given. */
export function resetWarnings(): void {
    warnedPartial = false;
}
