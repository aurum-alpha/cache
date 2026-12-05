// restoreCache and saveCache against an S3 store, with the same signatures,
// validation, archive format and failure behaviour as @actions/cache's own:
// a validation error throws, and every other failure is a warning and a miss
// (or an unsaved entry), never a failed step. Caching is optional.
//
// Derived from runs-on/cache (MIT), itself derived from actions/toolkit's
// packages/cache/src/cache.ts. The archive is made, compressed and unpacked by
// the toolkit's own code, so an entry here is byte-for-byte what GitHub's
// cache would hold.

import * as core from "@actions/core";
import {
    CopyObjectCommand,
    GetObjectCommand,
    HeadObjectCommand,
    paginateListObjectsV2,
    S3Client
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import * as fs from "fs";
import * as path from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";

import { S3Config } from "./config";
import {
    CompressionMethod,
    createTar,
    createTempDirectory,
    extractTar,
    getArchiveFileSizeInBytes,
    getCacheFileName,
    getCacheVersion,
    getCompressionMethod,
    listTar,
    resolvePaths,
    unlinkFile
} from "./toolkit";

// A store that is down must cost a job seconds, not minutes: a short connect
// timeout and one retry. The controller stops handing out the store within a
// health-check interval, so this only matters for runners started just before.
const CONNECT_TIMEOUT_MS = 2000;
// Idle time on an open socket before a request is abandoned.
const REQUEST_TIMEOUT_MS = 60000;
const MAX_ATTEMPTS = 2;

// An entry restored more than this long after it was written or last
// refreshed has its LastModified moved to now (refresh). The store's
// evictor removes the oldest LastModified first, so this makes it least
// recently used, to within a day, at one cheap request per entry per day.
export const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;

// Multipart upload: 32 MiB parts, four in flight.
const UPLOAD_PART_SIZE = 32 * 1024 * 1024;
const UPLOAD_QUEUE_SIZE = 4;

export class ValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "ValidationError";
        Object.setPrototypeOf(this, ValidationError.prototype);
    }
}

export function createClient(config: S3Config): S3Client {
    return new S3Client({
        endpoint: config.endpoint,
        region: config.region,
        forcePathStyle: true,
        credentials: {
            accessKeyId: config.accessKeyId,
            secretAccessKey: config.secretAccessKey
        },
        maxAttempts: MAX_ATTEMPTS,
        requestHandler: new NodeHttpHandler({
            connectionTimeout: CONNECT_TIMEOUT_MS,
            requestTimeout: REQUEST_TIMEOUT_MS
        })
    });
}

function checkPaths(paths: string[]): void {
    if (!paths || paths.length === 0) {
        throw new ValidationError(
            `Path Validation Error: At least one directory or file path is required`
        );
    }
}

function checkKey(key: string): void {
    if (key.length > 512) {
        throw new ValidationError(
            `Key Validation Error: ${key} cannot be larger than 512 characters.`
        );
    }
    if (!/^[^,]*$/.test(key)) {
        throw new ValidationError(
            `Key Validation Error: ${key} cannot contain commas.`
        );
    }
}

/**
 * Where a repository's entries for these paths live: one prefix per
 * repository and cache version. The version is the toolkit's own, a hash of
 * the paths and compression method, so an entry is only ever restored into
 * the paths and with the compression it was saved with, as on GitHub.
 */
export function objectPrefix(
    paths: string[],
    compressionMethod: CompressionMethod,
    enableCrossOsArchive: boolean
): string {
    const repository = process.env["GITHUB_REPOSITORY"] || "unknown";
    const version = getCacheVersion(
        paths,
        compressionMethod,
        enableCrossOsArchive
    );
    return `${repository}/${version}/`;
}

function isNotFound(error: unknown): boolean {
    const e = error as {
        name?: string;
        $metadata?: { httpStatusCode?: number };
    };
    return e?.name === "NotFound" || e?.$metadata?.httpStatusCode === 404;
}

/** The object's LastModified, or undefined when there is no such object. */
async function head(
    client: S3Client,
    bucket: string,
    key: string
): Promise<{ lastModified?: Date } | undefined> {
    try {
        const out = await client.send(
            new HeadObjectCommand({ Bucket: bucket, Key: key })
        );
        return { lastModified: out.LastModified };
    } catch (error) {
        if (isNotFound(error)) {
            return undefined;
        }
        throw error;
    }
}

async function exists(
    client: S3Client,
    bucket: string,
    key: string
): Promise<boolean> {
    return (await head(client, bucket, key)) !== undefined;
}

/** The most recently written key under a prefix, or undefined. */
async function newestUnder(
    client: S3Client,
    bucket: string,
    prefix: string
): Promise<{ key: string; lastModified: Date } | undefined> {
    let newest: { key: string; at: number } | undefined;
    for await (const page of paginateListObjectsV2(
        { client },
        { Bucket: bucket, Prefix: prefix }
    )) {
        for (const object of page.Contents ?? []) {
            const at = object.LastModified?.getTime() ?? 0;
            if (object.Key && (!newest || at > newest.at)) {
                newest = { key: object.Key, at };
            }
        }
    }
    return newest && { key: newest.key, lastModified: new Date(newest.at) };
}

/**
 * The entry to restore, matched as GitHub matches: the primary key exactly,
 * then the primary key as a prefix, then each restore key as a prefix in
 * order, the most recent entry winning within a prefix. Returns the matched
 * cache key and its object key.
 */
export async function findEntry(
    client: S3Client,
    bucket: string,
    prefix: string,
    keys: string[]
): Promise<
    { cacheKey: string; objectKey: string; lastModified?: Date } | undefined
> {
    const [primaryKey] = keys;
    const exact = await head(client, bucket, prefix + primaryKey);
    if (exact) {
        return {
            cacheKey: primaryKey,
            objectKey: prefix + primaryKey,
            lastModified: exact.lastModified
        };
    }
    for (const key of keys) {
        const newest = await newestUnder(client, bucket, prefix + key);
        if (newest) {
            return {
                cacheKey: newest.key.slice(prefix.length),
                objectKey: newest.key,
                lastModified: newest.lastModified
            };
        }
    }
    return undefined;
}

/**
 * Marks an entry as used now by copying it onto itself, which moves its
 * LastModified forward. The store shares the data, so nothing is uploaded
 * again. Skipped for an entry refreshed or written within REFRESH_AFTER_MS,
 * and best effort: a failure is logged and never fails the restore.
 */
export async function refresh(
    client: S3Client,
    bucket: string,
    objectKey: string,
    lastModified: Date | undefined,
    now: Date = new Date()
): Promise<boolean> {
    if (
        lastModified &&
        now.getTime() - lastModified.getTime() < REFRESH_AFTER_MS
    ) {
        return false;
    }
    try {
        await client.send(
            new CopyObjectCommand({
                Bucket: bucket,
                Key: objectKey,
                CopySource: `${bucket}/${objectKey
                    .split("/")
                    .map(encodeURIComponent)
                    .join("/")}`,
                MetadataDirective: "REPLACE"
            })
        );
        core.debug(`Refreshed ${objectKey}`);
        return true;
    } catch (error) {
        core.debug(
            `Failed to refresh ${objectKey}: ${(error as Error).message}`
        );
        return false;
    }
}

async function download(
    client: S3Client,
    bucket: string,
    objectKey: string,
    archivePath: string
): Promise<void> {
    const response = await client.send(
        new GetObjectCommand({ Bucket: bucket, Key: objectKey })
    );
    if (!response.Body) {
        throw new Error(`Empty response body for ${objectKey}`);
    }
    await pipeline(
        response.Body as Readable,
        fs.createWriteStream(archivePath)
    );
    const expected = response.ContentLength;
    const received = getArchiveFileSizeInBytes(archivePath);
    if (expected !== undefined && received !== expected) {
        throw new Error(
            `Download incomplete: expected ${expected} bytes, received ${received}`
        );
    }
}

function logSize(label: string, bytes: number): void {
    core.info(
        `${label}: ~${Math.round(bytes / (1024 * 1024))} MB (${bytes} B)`
    );
}

export async function restoreCache(
    config: S3Config,
    paths: string[],
    primaryKey: string,
    restoreKeys?: string[],
    options?: { lookupOnly?: boolean },
    enableCrossOsArchive = false,
    client: S3Client = createClient(config)
): Promise<string | undefined> {
    checkPaths(paths);
    const keys = [primaryKey, ...(restoreKeys || [])];
    if (keys.length > 10) {
        throw new ValidationError(
            `Key Validation Error: Keys are limited to a maximum of 10.`
        );
    }
    for (const key of keys) {
        checkKey(key);
    }

    core.info(`Using the S3 cache at ${config.endpoint}`);
    const compressionMethod = await getCompressionMethod();
    const prefix = objectPrefix(paths, compressionMethod, enableCrossOsArchive);
    let archivePath = "";
    try {
        const entry = await findEntry(client, config.bucket, prefix, keys);
        if (!entry) {
            return undefined;
        }
        if (options?.lookupOnly) {
            core.info("Lookup only - skipping download");
            await refresh(
                client,
                config.bucket,
                entry.objectKey,
                entry.lastModified
            );
            return entry.cacheKey;
        }

        archivePath = path.join(
            await createTempDirectory(),
            getCacheFileName(compressionMethod)
        );
        core.debug(`Archive Path: ${archivePath}`);
        await download(client, config.bucket, entry.objectKey, archivePath);

        if (core.isDebug()) {
            await listTar(archivePath, compressionMethod);
        }
        const size = getArchiveFileSizeInBytes(archivePath);
        logSize("Cache Size", size);
        if (size === 0) {
            throw new Error("Downloaded cache archive is empty (0 bytes).");
        }

        await extractTar(archivePath, compressionMethod);
        core.info("Cache restored successfully");
        await refresh(
            client,
            config.bucket,
            entry.objectKey,
            entry.lastModified
        );
        return entry.cacheKey;
    } catch (error) {
        core.warning(`Failed to restore: ${(error as Error).message}`);
        return undefined;
    } finally {
        if (archivePath) {
            try {
                await unlinkFile(archivePath);
            } catch (error) {
                core.debug(`Failed to delete archive: ${error}`);
            }
        }
    }
}

export async function saveCache(
    config: S3Config,
    paths: string[],
    key: string,
    enableCrossOsArchive = false,
    client: S3Client = createClient(config)
): Promise<number> {
    checkPaths(paths);
    checkKey(key);

    core.info(`Using the S3 cache at ${config.endpoint}`);
    const compressionMethod = await getCompressionMethod();
    const cachePaths = await resolvePaths(paths);
    core.debug(`Cache Paths: ${JSON.stringify(cachePaths)}`);
    if (cachePaths.length === 0) {
        throw new Error(
            `Path Validation Error: Path(s) specified in the action for caching do(es) not exist, hence no cache is being saved.`
        );
    }

    const objectKey =
        objectPrefix(paths, compressionMethod, enableCrossOsArchive) + key;
    const archiveFolder = await createTempDirectory();
    const archivePath = path.join(
        archiveFolder,
        getCacheFileName(compressionMethod)
    );
    try {
        // Entries are immutable, as on GitHub: an existing key is not
        // overwritten. Two jobs racing to save the same key both upload, and
        // the later one wins, which for equal keys is harmless.
        if (await exists(client, config.bucket, objectKey)) {
            core.info(
                `Failed to save: An entry with key ${key} already exists.`
            );
            return -1;
        }

        await createTar(archiveFolder, cachePaths, compressionMethod);
        if (core.isDebug()) {
            await listTar(archivePath, compressionMethod);
        }
        const size = getArchiveFileSizeInBytes(archivePath);
        logSize("Cache Size", size);

        const upload = new Upload({
            client,
            params: {
                Bucket: config.bucket,
                Key: objectKey,
                Body: fs.createReadStream(archivePath)
            },
            partSize: UPLOAD_PART_SIZE,
            queueSize: UPLOAD_QUEUE_SIZE
        });
        await upload.done();
        return 1;
    } catch (error) {
        core.warning(`Failed to save: ${(error as Error).message}`);
        return -1;
    } finally {
        try {
            await unlinkFile(archivePath);
        } catch (error) {
            core.debug(`Failed to delete archive: ${error}`);
        }
    }
}
