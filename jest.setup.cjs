// The fleet's runners carry GHR_ACTIONS_CACHE_*, which switch this action
// to the S3 store. Upstream's tests expect GitHub's cache, and the fork's
// set the variables they need themselves, so every test file starts with
// none, wherever it runs.
for (const name of Object.keys(process.env)) {
    if (name.startsWith("GHR_ACTIONS_CACHE_")) {
        delete process.env[name];
    }
}
