import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

jest.unstable_mockModule("@actions/core", () => ({
    getInput: jest.fn(
        (name: string) =>
            process.env[`INPUT_${name.replace(/ /g, "_").toUpperCase()}`] ?? ""
    ),
    warning: jest.fn(),
    info: jest.fn(),
    debug: jest.fn()
}));
jest.unstable_mockModule("@actions/cache", () => ({
    restoreCache: jest.fn(async () => "from-github"),
    saveCache: jest.fn(async () => 7)
}));
jest.unstable_mockModule("../src/s3/cache", () => ({
    restoreCache: jest.fn(async () => "from-s3"),
    saveCache: jest.fn(async () => 1)
}));

const core = await import("@actions/core");
const cache = await import("@actions/cache");
const s3 = await import("../src/s3/cache");
const { Env } = await import("../src/s3/config");
const backend = await import("../src/backend");

function setStore(): void {
    process.env[Env.Endpoint] = "https://actions-cache.aj78.network";
    process.env[Env.Bucket] = "actions-cache";
    process.env[Env.AccessKeyId] = "GKexample";
    process.env[Env.SecretAccessKey] = "secret";
}

function clear(): void {
    for (const name of Object.values(Env)) {
        delete process.env[name];
    }
}

beforeEach(() => {
    clear();
    jest.clearAllMocks();
});
afterEach(clear);

test("without a store, restore and save go to @actions/cache unchanged", async () => {
    expect(backend.usesS3()).toBe(false);
    await expect(
        backend.restoreCache(["p"], "k", ["r"], { lookupOnly: true }, true)
    ).resolves.toBe("from-github");
    expect(cache.restoreCache).toHaveBeenCalledWith(
        ["p"],
        "k",
        ["r"],
        { lookupOnly: true },
        true
    );
    await expect(
        backend.saveCache(["p"], "k", { uploadChunkSize: 5 }, false)
    ).resolves.toBe(7);
    expect(cache.saveCache).toHaveBeenCalledWith(
        ["p"],
        "k",
        { uploadChunkSize: 5 },
        false
    );
    expect(s3.restoreCache).not.toHaveBeenCalled();
    expect(s3.saveCache).not.toHaveBeenCalled();
});

test("with a store, restore and save go to S3 and never to GitHub", async () => {
    setStore();
    expect(backend.usesS3()).toBe(true);
    await expect(backend.restoreCache(["p"], "k", [])).resolves.toBe("from-s3");
    await expect(backend.saveCache(["p"], "k")).resolves.toBe(1);
    expect(cache.restoreCache).not.toHaveBeenCalled();
    expect(cache.saveCache).not.toHaveBeenCalled();
});

const gitHubSaveInput = "INPUT_GITHUB-SAVE";

test.each([
    ["unset", undefined, false],
    ["never", "never", false],
    ["always", "always", true],
    ["any case and spaces", "  Always ", true]
])("github-save %s", (_name, value, expected) => {
    if (value === undefined) {
        delete process.env[gitHubSaveInput];
    } else {
        process.env[gitHubSaveInput] = value;
    }
    expect(backend.savesToGitHub()).toBe(expected);
    expect(core.warning).not.toHaveBeenCalled();
    delete process.env[gitHubSaveInput];
});

test("an unknown github-save value warns and does not save to GitHub", () => {
    process.env[gitHubSaveInput] = "main-only";
    expect(backend.savesToGitHub()).toBe(false);
    expect(core.warning).toHaveBeenCalledTimes(1);
    delete process.env[gitHubSaveInput];
});
