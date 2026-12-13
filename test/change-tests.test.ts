import { expect, test } from "bun:test";
import { changeTests } from "../src/change-tests";
import { memGraph, addBlind } from "./helpers";

test("unchanged symbols in a changed file, imports, cycles and duplicate edges", () => {
  const graph = memGraph(["lib.ts", "lib.ts#fn", "a.ts", "b.ts", "a.test.ts"].map(id => ({id})), [
    {src: "a.ts", dst: "lib.ts#fn", kind: "calls"},
    {src: "b.ts", dst: "a.ts", kind: "imports"},
    {src: "a.ts", dst: "b.ts", kind: "imports"},
    {src: "a.test.ts", dst: "b.ts", kind: "imports"},
    {src: "a.test.ts", dst: "lib.ts#fn", kind: "tests"},
  ]);
  addBlind(graph, "a.ts", 1, "dynamic import");
  expect(changeTests(graph, graph, ["lib.ts"])).toEqual({paths:["a.test.ts"], blind:1, unindexed:[]});
  graph.close();
});

test("a removed file keeps its old consumers but drops deleted tests", () => {
  const before = memGraph(["lib.ts", "old.test.ts", "live.test.ts"].map(id => ({id})), [
    { src: "old.test.ts", dst: "lib.ts", kind: "imports" },
    { src: "live.test.ts", dst: "lib.ts", kind: "imports" },
  ]);
  const after = memGraph([{id:"live.test.ts"}]);
  expect(changeTests(before, after, ["lib.ts","old.test.ts"]).paths).toEqual(["live.test.ts"]);
  before.close(); after.close();
});

test("later files still count, missing data is explicit, docs stay quiet", () => {
  const changes = Array.from({length: 21}, (_, i) => i + ".ts");
  const graph = memGraph([...changes,"a.test.ts","z.test.ts"].map(id=>({id})), [
    {src:"a.test.ts", dst:"20.ts", kind:"imports"},
  ]);
  addBlind(graph, "z.test.ts", 5, "subprocess spawn: node");
  expect(changeTests(graph, graph, [...changes,"value.txt","README.md"])).toEqual({
    paths:["a.test.ts","z.test.ts"], blind:0, unindexed:["value.txt"]
  });
  graph.close();
});
