import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

jest.unstable_mockModule("@actions/core", () => ({
    warning: jest.fn(),
    info: jest.fn(),
    debug: jest.fn()
}));

const core = await import("@actions/core");
const { Env, getS3Config, resetWarnings } = await import("../src/s3/config");

const full = {
    [Env.Endpoint]: "https://actions-cache.aj78.network",
    [Env.Bucket]: "actions-cache",
    [Env.AccessKeyId]: "GKexample",
    [Env.SecretAccessKey]: "secret"
};

function clear(): void {
    for (const name of Object.values(Env)) {
        delete process.env[name];
    }
}

beforeEach(() => {
    clear();
    resetWarnings();
    jest.clearAllMocks();
});
afterEach(clear);

test("no settings: GitHub's cache, silently", () => {
    expect(getS3Config()).toBeUndefined();
    expect(core.warning).not.toHaveBeenCalled();
});

test("all four settings: the store, with Garage's region by default", () => {
    Object.assign(process.env, full);
    expect(getS3Config()).toEqual({
        endpoint: "https://actions-cache.aj78.network",
        bucket: "actions-cache",
        region: "garage",
        accessKeyId: "GKexample",
        secretAccessKey: "secret"
    });
});

test("a region, when set, is used", () => {
    Object.assign(process.env, full, { [Env.Region]: "us-east-1" });
    expect(getS3Config()?.region).toBe("us-east-1");
});

test("partial settings: GitHub's cache, and one warning naming what is missing", () => {
    Object.assign(process.env, full);
    delete process.env[Env.SecretAccessKey];
    expect(getS3Config()).toBeUndefined();
    expect(getS3Config()).toBeUndefined();
    expect(core.warning).toHaveBeenCalledTimes(1);
    expect(core.warning).toHaveBeenCalledWith(
        expect.stringContaining(Env.SecretAccessKey)
    );
});

test("whitespace-only values count as unset", () => {
    Object.assign(process.env, full, { [Env.Bucket]: "  " });
    expect(getS3Config()).toBeUndefined();
});

test("AWS_* credentials are never read", () => {
    process.env["AWS_ACCESS_KEY_ID"] = "job-own";
    process.env["AWS_SECRET_ACCESS_KEY"] = "job-own";
    expect(getS3Config()).toBeUndefined();
    delete process.env["AWS_ACCESS_KEY_ID"];
    delete process.env["AWS_SECRET_ACCESS_KEY"];
});
