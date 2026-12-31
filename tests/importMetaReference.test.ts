import assert from "node:assert/strict";
import ts from "typescript";
import { importMetaReference } from "../scripts/importMetaReference.mjs";
const source = ts.createSourceFile(
  "fixture.ts",
  `new Worker(new URL('./worker.ts',import.meta.url),{type:'module'}); new URL('./not-a-runtime-module.ts', location.href); new URL('https://example.com/remote.ts',import.meta.url);`,
  ts.ScriptTarget.Latest,
  true,
);
const references: string[] = [];
function visit(node: ts.Node) {
  const reference = importMetaReference(node);
  if (reference) references.push(reference);
  ts.forEachChild(node, visit);
}
visit(source);
assert.deepEqual(references, ["./worker.ts"]);
console.log("Literal import.meta module-worker ownership detection passed.");
