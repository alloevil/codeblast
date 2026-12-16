#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "codeblast-runtime-order-"));
const bin = path.join(process.cwd(), "dist", "bin.js");
const databases = { node: path.join(root, "node.db"), bun: path.join(root, "bun.db") };
const wrapper = path.join(root, "run.mjs");
const columns = {
  nodes: "id,kind,name,file,line,end_line,exported,signature,src_file",
  edges: "src,dst,kind,file,line,confidence,src_file",
  blind_spots: "file,line,reason,src_file",
  files: "path,hash",
  import_bindings: "importer,imported,names,star,src_file",
  meta: "key,value",
};

function run(runtime, database, order) {
  const result = spawnSync(runtime, [wrapper, root, database, order], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${runtime} index failed: ${result.error?.message ?? result.stderr}`);
  return JSON.parse(result.stdout);
}

function rows(database, table, selection) {
  const db = new DatabaseSync(database, { readOnly: true });
  try { return db.prepare(`SELECT ${selection} FROM ${table} ORDER BY ${selection}`).all(); }
  finally { db.close(); }
}

try {
  fs.mkdirSync(path.join(root, "z-config", "src"), { recursive: true });
  fs.mkdirSync(path.join(root, "a-config", "src"), { recursive: true });
  fs.mkdirSync(path.join(root, "types", "fixture-global"), { recursive: true });
  fs.writeFileSync(path.join(root, "z-config", "tsconfig.json"), JSON.stringify({ compilerOptions: { types: [] }, include: ["src"] }));
  fs.writeFileSync(path.join(root, "a-config", "tsconfig.json"), JSON.stringify({ compilerOptions: { typeRoots: ["../types"], types: ["fixture-global"] }, include: ["src"] }));
  fs.writeFileSync(path.join(root, "types", "fixture-global", "index.d.ts"), "declare function fixtureGlobal(): void;\n");
  fs.writeFileSync(path.join(root, "orphan.ts"), "export function useFixtureGlobal() { fixtureGlobal(); }\n");
  fs.writeFileSync(wrapper, `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const original = fs.readdirSync;
    const requestedOrder = process.argv[4];
    fs.readdirSync = function (...args) {
      const values = original.apply(this, args);
      const direction = requestedOrder === "descending" ? -1 : 1;
      return Array.isArray(values) ? [...values].sort((a, b) => {
        const left = typeof a === "string" ? a : a.name;
        const right = typeof b === "string" ? b : b.name;
        return left < right ? -direction : left > right ? direction : 0;
      }) : values;
    };
    syncBuiltinESMExports();
    process.argv = [process.execPath, ${JSON.stringify(bin)}, "index", process.argv[2], "--db", process.argv[3]];
    await import(${JSON.stringify(pathToFileURL(bin).href)});
  `);

  const outputs = {
    node: run(process.execPath, databases.node, "descending"),
    bun: run(process.env.CODEBLAST_BUN ?? "bun", databases.bun, "ascending"),
  };
  const equality = Object.fromEntries(Object.entries(columns).map(([table, selection]) => [
    table,
    JSON.stringify(rows(databases.node, table, selection)) === JSON.stringify(rows(databases.bun, table, selection)),
  ]));
  const passed = Object.values(equality).every(Boolean);
  console.log(JSON.stringify({ passed, equality, outputs }));
  if (!passed) process.exitCode = 1;
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
