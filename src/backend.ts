// Which cache backs this run: the S3 store the runner names, or GitHub's
// cache service through @actions/cache, as upstream. The rest of the action
// calls these three functions instead of @actions/cache, and nothing else in
// it knows which backend answered.
import * as cache from "@actions/cache";

import * as s3 from "./s3/cache";
import { getS3Config } from "./s3/config";

/** True when the runner names an S3 store, whatever GitHub's service says. */
export function usesS3(): boolean {
    return getS3Config() !== undefined;
}

export async function restoreCache(
    paths: string[],
    primaryKey: string,
    restoreKeys?: string[],
    options?: { lookupOnly?: boolean },
    enableCrossOsArchive?: boolean
): Promise<string | undefined> {
    const config = getS3Config();
    if (config) {
        return s3.restoreCache(
            config,
            paths,
            primaryKey,
            restoreKeys,
            options,
            enableCrossOsArchive
        );
    }
    return cache.restoreCache(
        paths,
        primaryKey,
        restoreKeys,
        options,
        enableCrossOsArchive
    );
}

export async function saveCache(
    paths: string[],
    key: string,
    options?: { uploadChunkSize?: number },
    enableCrossOsArchive?: boolean
): Promise<number> {
    const config = getS3Config();
    if (config) {
        return s3.saveCache(config, paths, key, enableCrossOsArchive);
    }
    return cache.saveCache(paths, key, options, enableCrossOsArchive);
}
