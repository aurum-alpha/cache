// Which cache backs this run: the S3 store the runner names, or GitHub's
// cache service through @actions/cache, as upstream. The rest of the action
// calls these three functions instead of @actions/cache, and nothing else in
// it knows which backend answered.
import * as cache from "@actions/cache";
import * as core from "@actions/core";

import { Inputs } from "./constants";
import * as s3 from "./s3/cache";
import { getS3Config } from "./s3/config";

/** True when the runner names an S3 store, whatever GitHub's service says. */
export function usesS3(): boolean {
    return getS3Config() !== undefined;
}

/**
 * Whether a save may go to GitHub's cache service, read from `github-save`.
 *
 * GitHub's cache is billed storage, and an entry a pull request saves there
 * is readable by that pull request alone. So with no LAN store the fork
 * saves nothing unless the step says `always`. The LAN store keeps entries
 * per repository and is not billed, so it is not asked: `saveImpl` reads
 * this only when `usesS3()` is false. Unset is `never`, and so is a value
 * this does not know, with a warning.
 */
export function savesToGitHub(): boolean {
    const value = core.getInput(Inputs.GitHubSave).trim().toLowerCase();
    if (value === "always") {
        return true;
    }
    if (value !== "" && value !== "never") {
        core.warning(
            `${Inputs.GitHubSave} is "${value}", which is neither "never" nor "always"; not saving to GitHub's cache.`
        );
    }
    return false;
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
