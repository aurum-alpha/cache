// Internals of @actions/cache this backend reuses, so a cache archive is
// made, compressed, named and unpacked exactly as the stock path does it.
//
// @actions/cache v6 is an ES module whose package.json "exports" names only
// its top level, so `@actions/cache/lib/internal/...` does not resolve. These
// imports name the files by path instead. They are pinned by the lockfile like
// the rest of the package; a toolkit bump that moves or renames one fails the
// build here, not at run time.
export {
    createTar,
    extractTar,
    listTar
} from "../../node_modules/@actions/cache/lib/internal/tar.js";
export {
    createTempDirectory,
    getArchiveFileSizeInBytes,
    getCacheFileName,
    getCacheVersion,
    getCompressionMethod,
    resolvePaths,
    unlinkFile
} from "../../node_modules/@actions/cache/lib/internal/cacheUtils.js";
export type { CompressionMethod } from "../../node_modules/@actions/cache/lib/internal/constants.js";
