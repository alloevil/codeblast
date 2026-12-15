// Preloaded only for explicitly instrumented Vitest runs and their workers.
const fs = require("node:fs");
const path = require("node:path");
const { fileURLToPath, pathToFileURL } = require("node:url");
const { syncBuiltinESMExports } = require("node:module");
const settings = JSON.parse(fs.readFileSync(process.env.CODEBLAST_READ_CONFIG, "utf8"));
const tracked = new Set(settings.tracked);
const { getCallSites } = require("node:util");
// Index frames once per worker. Capture cost per frame is independent of suite count.
const tests = new Map();
const roots = [settings.root + path.sep, pathToFileURL(settings.root).href + "/"];
for (const test of settings.tests) {
  const absolute = path.resolve(settings.root, test);
  tests.set(absolute, test);
  tests.set(pathToFileURL(absolute).href, test);
}
const seen = new Set();
const append = fs.appendFileSync;
function capture(input, method, allowed = tracked) {
  try {
    if (input instanceof URL) input = fileURLToPath(input);
    if (typeof input !== "string") return;
    const file = path.relative(settings.root, input).split(path.sep).join("/");
    if (!allowed.has(file)) return;
    // Glob helpers can be deeper than the default Error stack. Do not
    // change the suite's stackTraceLimit or prepareStackTrace.
    if (allowed !== tracked && getCallSites) {
      for (const frame of getCallSites(64)) {
        const test = tests.get(frame.scriptName);
        if (test && frame.lineNumber > 0) return { file, test, method, line: frame.lineNumber };
      }
    }
    for (const frame of new Error().stack.split("\n").slice(2)) {
      const location = /:(\d+):\d+\)?$/.exec(frame);
      if (!location) continue;
      for (const root of roots) {
        const at = frame.indexOf(root);
        if (at < 0) continue;
        const test = tests.get(frame.slice(at, location.index));
        if (test && file !== test) return { file, test, method, line: Number(location[1]) };
      }
    }
  } catch {}
}
function record(row) {
  if (!row) return;
  const key = JSON.stringify(row);
  if (seen.has(key)) return;
  seen.add(key);
  append(settings.output, key + "\n");
}
const sync = fs.readFileSync,
  callback = fs.readFile,
  promise = fs.promises.readFile;
fs.readFileSync = function (input, ...args) {
  const data = sync.call(this, input, ...args);
  record(capture(input, "sync"));
  return data;
};
fs.readFile = function (input, ...args) {
  const row = capture(input, "callback");
  const done = args.at(-1);
  if (row && typeof done === "function")
    args[args.length - 1] = function (err, ...rest) {
      if (!err) record(row);
      return done.call(this, err, ...rest);
    };
  return callback.call(this, input, ...args);
};
fs.promises.readFile = async function (input, ...args) {
  const row = capture(input, "promise");
  const data = await promise.call(this, input, ...args);
  record(row);
  return data;
};
if (settings.directories) {
  const dirs = new Set(settings.directories);
  const { readdirSync, readdir } = fs;
  const list = fs.promises.readdir;
  fs.readdirSync = function (input, ...args) {
    const data = readdirSync.call(this, input, ...args);
    record(capture(input, "readdirSync", dirs));
    return data;
  };
  fs.readdir = function (input, ...args) {
    const row = capture(input, "readdir", dirs);
    const done = args.at(-1);
    if (row && typeof done === "function")
      args[args.length - 1] = function (err, ...rest) {
        if (!err) record(row);
        return done.call(this, err, ...rest);
      };
    return readdir.call(this, input, ...args);
  };
  fs.promises.readdir = async function (input, ...args) {
    const row = capture(input, "promises.readdir", dirs);
    const data = await list.call(this, input, ...args);
    record(row);
    return data;
  };
}
syncBuiltinESMExports();
