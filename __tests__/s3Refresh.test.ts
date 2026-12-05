import { beforeEach, expect, jest, test } from "@jest/globals";

jest.unstable_mockModule("@actions/core", () => ({
    warning: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
    isDebug: jest.fn(() => false)
}));

const { CopyObjectCommand, HeadObjectCommand } =
    await import("@aws-sdk/client-s3");
const { refresh, restoreCache, REFRESH_AFTER_MS } =
    await import("../src/s3/cache");

type Sent = { name: string; input: Record<string, unknown> };

// A client that records each command and answers it from handlers, keyed
// by the command's class name. A command with no handler throws.
function fakeClient(
    handlers: Record<string, (input: Record<string, unknown>) => unknown>
) {
    const sent: Sent[] = [];
    const client = {
        send: jest.fn(async (command: { input: Record<string, unknown> }) => {
            const name = command.constructor.name;
            sent.push({ name, input: command.input });
            const handler = handlers[name];
            if (!handler) {
                throw new Error(`unexpected ${name}`);
            }
            return handler(command.input);
        })
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { client: client as any, sent };
}

const now = new Date("2026-12-05T12:00:00Z");
const old = new Date(now.getTime() - REFRESH_AFTER_MS - 1000);
const recent = new Date(now.getTime() - 60 * 1000);

beforeEach(() => {
    jest.clearAllMocks();
    process.env["GITHUB_REPOSITORY"] = "aurum-alpha/example";
});

test("an entry older than a day is copied onto itself", async () => {
    const { client, sent } = fakeClient({ CopyObjectCommand: () => ({}) });
    const key = "aurum-alpha/example/v1/go build Linux-1";
    expect(await refresh(client, "actions-cache", key, old, now)).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].name).toBe(CopyObjectCommand.name);
    expect(sent[0].input).toEqual({
        Bucket: "actions-cache",
        Key: key,
        CopySource: "actions-cache/aurum-alpha/example/v1/go%20build%20Linux-1",
        MetadataDirective: "REPLACE"
    });
});

test("an entry used within the day is left alone", async () => {
    const { client, sent } = fakeClient({});
    expect(await refresh(client, "actions-cache", "k", recent, now)).toBe(
        false
    );
    expect(sent).toHaveLength(0);
});

test("an entry with no LastModified is refreshed", async () => {
    const { client, sent } = fakeClient({ CopyObjectCommand: () => ({}) });
    expect(await refresh(client, "actions-cache", "k", undefined, now)).toBe(
        true
    );
    expect(sent).toHaveLength(1);
});

test("a failed refresh is reported, never thrown", async () => {
    const { client } = fakeClient({
        CopyObjectCommand: () => {
            throw new Error("AccessDenied");
        }
    });
    await expect(refresh(client, "actions-cache", "k", old, now)).resolves.toBe(
        false
    );
});

test("a lookup-only hit on an old entry refreshes it", async () => {
    const { client, sent } = fakeClient({
        // restoreCache reads the real clock.
        HeadObjectCommand: () => ({
            LastModified: new Date(Date.now() - REFRESH_AFTER_MS - 1000)
        }),
        CopyObjectCommand: () => ({})
    });
    const config = {
        endpoint: "https://actions-cache.lan",
        bucket: "actions-cache",
        region: "garage",
        accessKeyId: "GK1",
        secretAccessKey: "s"
    };
    const hit = await restoreCache(
        config,
        ["payload"],
        "key-1",
        [],
        { lookupOnly: true },
        false,
        client
    );
    expect(hit).toBe("key-1");
    expect(sent.map(s => s.name)).toEqual([
        HeadObjectCommand.name,
        CopyObjectCommand.name
    ]);
    expect(String(sent[1].input.Key)).toMatch(
        /^aurum-alpha\/example\/[0-9a-f]+\/key-1$/
    );
});
