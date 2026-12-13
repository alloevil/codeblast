// Preloaded only inside the baseline Vitest process and its workers.
const fs = require("node:fs");
const path = require("node:path");
const { fileURLToPath, pathToFileURL } = require("node:url");
const { syncBuiltinESMExports } = require("node:module");
const settings = JSON.parse(fs.readFileSync(process.env.CODEBLAST_READ_CONFIG, "utf8"));
const tracked = new Set(settings.tracked);
const tests = settings.tests.map((test) => {
  const absolute = path.resolve(settings.root, test);
  return { test, markers: [absolute + ":", pathToFileURL(absolute).href + ":"] };
});
const seen = new Set();
const append = fs.appendFileSync;
function capture(input, method) {
  try {
    if (input instanceof URL) input = fileURLToPath(input);
    if (typeof input !== "string") return;
    const file = path.relative(settings.root, input).split(path.sep).join("/");
    if (!tracked.has(file)) return;
    for (const frame of new Error().stack.split("\n").slice(2)) {
      for (const { test, markers } of tests) {
        if (file === test) continue;
        for (const marker of markers) {
          const at = frame.indexOf(marker);
          if (at < 0) continue;
          const location = /^(\d+):\d+\)?$/.exec(frame.slice(at + marker.length));
          if (location) return { file, test, method, line: Number(location[1]) };
        }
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
syncBuiltinESMExports();
