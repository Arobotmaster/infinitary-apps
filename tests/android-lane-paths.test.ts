import ts from "typescript";
import { expect, it } from "vitest";
import { batchRunsAndroid } from "../scripts/affected-android.ts";
import { journeyReach } from "../scripts/android-test-plan.ts";
import { loadYamlFile, read } from "./helpers/releaseWorkflows";

function scriptInputs(path: string): string[] {
  const source = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true);
  const inputs: string[] = [];
  function visit(node: ts.Node): void {
    if (ts.isStringLiteral(node)) {
      const { parent, text } = node;
      const argument = ts.isArrayLiteralExpression(parent) ? parent.parent : parent;
      // Read imports and call arguments, not the path lists the selector itself declares.
      if (
        ts.isImportDeclaration(parent) ||
        ts.isCallExpression(argument) ||
        ts.isNewExpression(argument)
      ) {
        if (/^\.\/[\w-]+\.(?:ts|json)$/.test(text)) inputs.push(`scripts/${text.slice(2)}`);
        if (/^scripts\/[\w-]+\.(?:ts|sh)$/.test(text)) inputs.push(text);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return inputs;
}

// docs/testing.md, "The Android check on request": a change to the check itself selects it.
it("selects Android for each script the workflow and Android runner read", () => {
  const scripts = new Set(
    [
      loadYamlFile(".github/workflows/android.yml"),
      loadYamlFile(".github/actions/android-tailscale/action.yml"),
    ].flatMap((yaml) => JSON.stringify(yaml).match(/\bscripts\/[\w-]+\.(?:ts|sh)\b/g) ?? []),
  );
  expect(scripts.size).toBeGreaterThan(0);
  for (const path of scripts) {
    // The shared test-home entrypoint is an input, but its desktop dependency graph is not owned by this lane.
    if (path.endsWith(".ts") && path !== "scripts/phone-test-home.ts") {
      for (const input of scriptInputs(path)) scripts.add(input);
    }
  }

  expect([...scripts].filter((path) => !batchRunsAndroid([path]))).toEqual([]);
  expect([...scripts].filter((path) => journeyReach([path]).parts.length === 0)).toEqual([]);
});
