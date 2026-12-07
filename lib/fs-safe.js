'use strict';
/**
 * Shared zero-dependency filesystem safety helpers for StoryTeller.
 *
 * Enforces fail-closed `lstatSync` symlink checks (ancestor chains, leaf targets,
 * and recursive directory trees), bounded regular-file UTF-8 reads (`O_NOFOLLOW`
 * where supported), strict plain-object JSON parsing, atomic `O_EXCL|O_NOFOLLOW`
 * sibling-temp writes with guaranteed `.tmp` cleanup on failure, `O_NOFOLLOW`
 * appends, and `$CREW_CONFIG_DIR` path resolution.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DARWIN_SYSTEM_SYMLINKS = new Set(['/var', '/tmp', '/etc']);
const DEFAULT_MAX_CONFIG_BYTES = 2 * 1024 * 1024;

function assertNonEmptyPath(targetPath, label) {
  if (typeof targetPath !== 'string' || !targetPath.trim() || targetPath.includes('\0')) {
    throw new Error(`Invalid ${label || 'path'}: expected non-empty path without null bytes`);
  }
}

/**
 * Inspect `targetPath` via `fs.lstatSync` without following symlinks.
 * Throws if `targetPath` is a symlink (including dangling symlinks); returns `null` on `ENOENT`.
 */
function assertNotSymlinkIfExists(targetPath, label = 'path') {
  assertNonEmptyPath(targetPath, label);
  try {
    const st = fs.lstatSync(targetPath);
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing symlink at ${label}: ${targetPath}`);
    }
    return st;
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

/**
 * Walk every path component from `stopDir` (or filesystem root) down to `targetPath`
 * and verify no component is a symlink. Skips macOS system root symlinks (`/var`,
 * `/tmp`, `/etc`) only when they are intermediate ancestors, never when they are the leaf.
 */
function assertNoAncestorSymlinks(targetPath, label = 'path', stopDir = null) {
  assertNonEmptyPath(targetPath, label);
  const resolved = path.resolve(targetPath);
  const root = path.parse(resolved).root;
  const stop = stopDir ? path.resolve(stopDir) : root;
  const chain = [];
  let current = resolved;
  while (true) {
    chain.push(current);
    if (current === stop || current === root) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  for (const p of chain.reverse()) {
    if (process.platform === 'darwin' && p !== resolved && DARWIN_SYSTEM_SYMLINKS.has(p)) {
      continue;
    }
    assertNotSymlinkIfExists(p, label);
  }
}

const DEFAULT_MAX_TREE_DEPTH = 64;
const DEFAULT_MAX_TREE_ENTRIES = 100000;

/**
 * Walk an existing directory tree iteratively with `fs.lstatSync` (never following
 * symlinks) and throw immediately if the root or any nested file/subdirectory is a symlink.
 * Enforces `(dev, ino)` cycle detection, depth cap, and entry-count cap.
 * Returns `null` if `rootPath` does not exist (`ENOENT`).
 */
function assertNoSymlinksInTree(rootPath, label = 'directory tree', options = {}) {
  const rootStat = assertNotSymlinkIfExists(rootPath, label);
  if (!rootStat || !rootStat.isDirectory()) return rootStat;

  const maxDepth =
    Number.isInteger(options && options.maxDepth) && options.maxDepth > 0
      ? options.maxDepth
      : DEFAULT_MAX_TREE_DEPTH;
  const maxEntries =
    Number.isInteger(options && options.maxEntries) && options.maxEntries > 0
      ? options.maxEntries
      : DEFAULT_MAX_TREE_ENTRIES;

  const visitedDirs = new Set();
  const dirKey = (st) => `${st.dev}:${st.ino}`;
  visitedDirs.add(dirKey(rootStat));

  const stack = [{ dir: path.resolve(rootPath), depth: 0 }];
  let seenEntries = 0;

  while (stack.length > 0) {
    const { dir: currentDir, depth } = stack.pop();
    if (depth >= maxDepth) {
      throw new Error(`Refusing excessively deep ${label} (> ${maxDepth} levels): ${currentDir}`);
    }
    const entries = fs.readdirSync(currentDir).sort().reverse();
    for (const entryName of entries) {
      seenEntries += 1;
      if (seenEntries > maxEntries) {
        throw new Error(`Refusing oversized ${label} (> ${maxEntries} entries): ${rootPath}`);
      }
      const entryPath = path.join(currentDir, entryName);
      const st = fs.lstatSync(entryPath);
      if (st.isSymbolicLink()) {
        throw new Error(`Refusing nested symlink in ${label}: ${entryPath}`);
      }
      if (st.isDirectory()) {
        const key = dirKey(st);
        if (visitedDirs.has(key)) {
          continue;
        }
        visitedDirs.add(key);
        stack.push({ dir: entryPath, depth: depth + 1 });
      }
    }
  }
  return rootStat;
}

/**
 * Read a UTF-8 regular file after verifying no ancestor or leaf symlinks exist,
 * `st.isFile()` holds, and byte size does not exceed `maxBytes`.
 */
function readRegularFileBounded(
  filePath,
  maxBytes = DEFAULT_MAX_CONFIG_BYTES,
  label = 'file',
  stopDir = null
) {
  if (!Number.isInteger(maxBytes) || maxBytes < 0) {
    throw new Error(`Invalid maxBytes for ${label}: ${maxBytes}`);
  }
  assertNoAncestorSymlinks(filePath, label, stopDir);
  const resolved = path.resolve(filePath);
  const st = fs.lstatSync(resolved);
  if (st.isSymbolicLink()) {
    throw new Error(`Refusing symlink at ${label}: ${filePath}`);
  }
  if (!st.isFile()) {
    throw new Error(`Invalid ${label}: must be a regular file (${filePath})`);
  }
  if (st.size > maxBytes) {
    throw new Error(
      `Invalid ${label}: size ${st.size} bytes exceeds ${maxBytes} byte limit (${filePath})`
    );
  }

  const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const fd = fs.openSync(resolved, openFlags);
  try {
    const fdSt = fs.fstatSync(fd);
    if (!fdSt.isFile()) {
      throw new Error(`Invalid ${label}: must be a regular file (${filePath})`);
    }
    if (fdSt.size > maxBytes) {
      throw new Error(
        `Invalid ${label}: size ${fdSt.size} bytes exceeds ${maxBytes} byte limit (${filePath})`
      );
    }
    if (maxBytes === 0) {
      const probe = Buffer.alloc(1);
      if (fs.readSync(fd, probe, 0, 1, 0) > 0) {
        throw new Error(`Invalid ${label}: content exceeds 0 byte limit (${filePath})`);
      }
      return '';
    }
    const chunks = [];
    let total = 0;
    const buf = Buffer.allocUnsafe(Math.min(65536, maxBytes + 1));
    while (true) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      total += n;
      if (total > maxBytes) {
        throw new Error(`Invalid ${label}: content exceeds ${maxBytes} byte limit (${filePath})`);
      }
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    return Buffer.concat(chunks, total).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Parse a JSON string and verify the top-level value is a non-null plain object (not an array).
 */
function parseJsonPlainObject(rawText, label = 'JSON config') {
  if (typeof rawText !== 'string') {
    throw new Error(`Invalid ${label}: expected JSON string`);
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new Error(
      `Invalid ${label}: malformed JSON (${err && err.message ? err.message : String(err)})`
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid ${label}: expected top-level JSON object`);
  }
  return parsed;
}

function writeFullBuffer(fd, buf, label, targetPath) {
  let offset = 0;
  while (offset < buf.length) {
    const written = fs.writeSync(fd, buf, offset, buf.length - offset);
    if (written <= 0) {
      throw new Error(`Short write to ${label}: ${targetPath}`);
    }
    offset += written;
  }
}

/**
 * Atomically write `content` to `filePath` via an exclusive (`O_CREAT|O_EXCL|O_NOFOLLOW`)
 * sibling `.tmp` file after verifying `assertNoAncestorSymlinks`. Guarantees `.tmp` cleanup
 * on write, fsync, chmod, or rename failure without removing symlinks or directories.
 */
function writeAtomicNoFollow(filePath, content, label = 'file', mode = 0o600, stopDir = null) {
  if (typeof content !== 'string' && !Buffer.isBuffer(content)) {
    throw new TypeError(`Invalid content for ${label}: expected string or Buffer`);
  }
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  assertNoAncestorSymlinks(resolved, label, stopDir);
  fs.mkdirSync(dir, { recursive: true });

  const tmpPath = `${resolved}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const openFlags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    fs.constants.O_EXCL |
    (fs.constants.O_NOFOLLOW || 0);
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');

  let fd = null;
  let createdTmp = false;
  try {
    fd = fs.openSync(tmpPath, openFlags, mode);
    createdTmp = true;
    writeFullBuffer(fd, buf, label, tmpPath);
    try {
      fs.fsyncSync(fd);
    } catch {
      // Best-effort fsync (may not be supported on all filesystems)
    }
    fs.closeSync(fd);
    fd = null;
    if (process.platform !== 'win32') {
      fs.chmodSync(tmpPath, mode);
    }
    assertNotSymlinkIfExists(resolved, label);
    fs.renameSync(tmpPath, resolved);
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error during cleanup
      }
    }
    if (createdTmp || (err && err.code !== 'EEXIST')) {
      try {
        const st = fs.lstatSync(tmpPath);
        if (!st.isSymbolicLink() && st.isFile()) {
          fs.unlinkSync(tmpPath);
        }
      } catch {
        // Best-effort cleanup if tmpPath was never created or already removed
      }
    }
    throw err;
  }
}

/**
 * Append `content` to `filePath` without following ancestor or leaf symlinks.
 */
function appendFileNoFollow(filePath, content, label = 'file', mode = 0o600, stopDir = null) {
  if (typeof content !== 'string' && !Buffer.isBuffer(content)) {
    throw new TypeError(`Invalid content for ${label}: expected string or Buffer`);
  }
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  assertNoAncestorSymlinks(resolved, label, stopDir);
  const existing = assertNotSymlinkIfExists(resolved, label);
  if (existing && !existing.isFile()) {
    throw new Error(`Invalid ${label}: must be a regular file (${filePath})`);
  }
  fs.mkdirSync(dir, { recursive: true });

  const openFlags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    fs.constants.O_APPEND |
    (fs.constants.O_NOFOLLOW || 0);
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  const fd = fs.openSync(resolved, openFlags, mode);
  try {
    const fdSt = fs.fstatSync(fd);
    if (!fdSt.isFile()) {
      throw new Error(`Invalid ${label}: must be a regular file (${filePath})`);
    }
    writeFullBuffer(fd, buf, label, resolved);
  } finally {
    fs.closeSync(fd);
  }
}

function getHomeDir(env = process.env) {
  const safeEnv = env || process.env;
  const fromEnv = [safeEnv.HOME, safeEnv.USERPROFILE].find(
    (v) => typeof v === 'string' && v.trim() !== ''
  );
  return fromEnv ? fromEnv.trim() : os.homedir();
}

/**
 * Resolve the Crew configuration root directory supporting `CREW_CONFIG_DIR`,
 * `XDG_CONFIG_HOME`, and `HOME` / `USERPROFILE` fallbacks.
 */
function resolveCrewConfigDir(env = process.env) {
  const safeEnv = env || process.env;
  if (safeEnv.CREW_CONFIG_DIR && String(safeEnv.CREW_CONFIG_DIR).trim()) {
    return path.resolve(String(safeEnv.CREW_CONFIG_DIR).trim());
  }
  const home = getHomeDir(safeEnv);
  const configBase =
    safeEnv.XDG_CONFIG_HOME && String(safeEnv.XDG_CONFIG_HOME).trim()
      ? path.resolve(String(safeEnv.XDG_CONFIG_HOME).trim())
      : path.join(home, '.config');
  return path.join(configBase, 'crew');
}

module.exports = {
  DARWIN_SYSTEM_SYMLINKS,
  DEFAULT_MAX_CONFIG_BYTES,
  assertNotSymlinkIfExists,
  assertNoAncestorSymlinks,
  assertNoSymlinksInTree,
  readRegularFileBounded,
  parseJsonPlainObject,
  writeAtomicNoFollow,
  appendFileNoFollow,
  getHomeDir,
  resolveCrewConfigDir,
};
