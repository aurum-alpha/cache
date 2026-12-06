// A fleet runner names the LAN store in its environment, and the action reads
// it at run time. A test that wants the store sets these itself; every other
// test must see GitHub's cache, whichever runner it runs on.
for (const name of Object.keys(process.env)) {
    if (name.startsWith("GHR_ACTIONS_CACHE_")) {
        delete process.env[name];
    }
}
