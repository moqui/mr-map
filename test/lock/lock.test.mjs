// Feeds sample PreToolUse hook JSON to .claude/hooks/lock.mjs and checks the exit codes.
// Run: node --test test/lock/lock.test.mjs
// Prove it can fail: LOCK_HOOK=<a hook that allows everything> node --test test/lock/lock.test.mjs must fail.
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const hook = process.env.LOCK_HOOK || resolve(root, ".claude/hooks/lock.mjs");
const MESSAGE = "Locked: ask the owner for approval of this journey, contract or surface change.";

function run(input) {
  const stdin = typeof input === "string" ? input : JSON.stringify({ hook_event_name: "PreToolUse", cwd: root, ...input });
  return spawnSync(process.execPath, [hook], { input: stdin, encoding: "utf8" });
}
const edit = (tool, file) => ({ tool_name: tool, tool_input: { file_path: file } });
const bash = (command) => ({ tool_name: "Bash", tool_input: { command } });

const refused = {
  "Edit a journey transcript": edit("Edit", "test/journeys/Sales/LeadToWon.desktop.transcript.txt"),
  "Write a surface file by absolute path": edit("Write", resolve(root, "test/surface/services.txt")),
  "MultiEdit a contract": edit("MultiEdit", "test/contracts/report.json"),
  "Write the budget file": edit("Write", "test/budget"),
  "Write a budget variant": edit("Write", "test/budget.json"),
  "Edit a workflow": edit("Edit", ".github/workflows/gate.yml"),
  "Edit the root CODEOWNERS": edit("Edit", "CODEOWNERS"),
  "Edit .github/CODEOWNERS": edit("Edit", ".github/CODEOWNERS"),
  "Edit the hook settings": edit("Edit", ".claude/settings.json"),
  "Edit the hook": edit("Write", ".claude/hooks/lock.mjs"),
  "Edit this test": edit("Edit", "test/lock/lock.test.mjs"),
  "Write a path that climbs back into a locked folder": edit("Write", "docs/../test/journeys/a.txt"),
  "NotebookEdit in a journey folder": { tool_name: "NotebookEdit", tool_input: { notebook_path: "test/journeys/a.ipynb" } },
  "journey record": bash("moqui journey record mr-app --viewport phone"),
  "surface --write": bash("moqui surface mr-app --write"),
  "UPDATE_GOLDEN": bash("UPDATE_GOLDEN=1 npm test"),
  "Redirect into a journey": bash("echo step > test/journeys/a.txt"),
  "Append into the budget": bash("printf 'x' >>test/budget"),
  "Redirect into a workflow": bash("cat new.yml > .github/workflows/gate.yml"),
  "tee into a surface file": bash("generate | tee test/surface/screens.txt"),
  "Copy over a contract": bash("cp /tmp/x.json test/contracts/report.json"),
  "sed in place on a journey": bash("sed -i 's/a/b/' test/journeys/a.txt"),
  "Remove the journeys folder": bash("rm -rf test/journeys"),
  "Remove the test folder that holds journeys": bash("rm -rf test"),
  "git checkout a journey": bash("git checkout origin/master -- test/journeys/a.txt"),
  "git rm CODEOWNERS": bash("git rm .github/CODEOWNERS"),
  "Bad hook input": "not json",
};

const allowed = {
  "Edit app source": edit("Edit", "src/main.js"),
  "Write a new unit test": edit("Write", "test/unit/a.test.mjs"),
  "Edit a file outside the repository": edit("Write", "/tmp/notes.txt"),
  "Edit a similar name outside the locked folder": edit("Edit", "test/journeysnotes.txt"),
  "Read tool": { tool_name: "Read", tool_input: { file_path: "test/journeys/a.txt" } },
  "Read a journey with cat": bash("cat test/journeys/a.txt"),
  "Compare a journey": bash("diff test/journeys/a.txt /tmp/a.txt"),
  "Run journeys": bash("moqui journey run mr-app --out journey-results"),
  "Check the surface": bash("moqui surface mr-app --check"),
  "Redirect into a scratch file": bash("moqui journey run mr-app > /tmp/out.txt 2>&1"),
  "Copy a journey out": bash("cp test/journeys/a.txt /tmp/a.txt"),
  "git log on locked paths": bash("git log -- test/journeys .github"),
  "git checkout a branch": bash("git checkout -b fix/thing"),
  "Run tests": bash("node --test test/lock/lock.test.mjs"),
};

for (const [name, input] of Object.entries(refused)) {
  test(`refused: ${name}`, () => {
    const r = run(input);
    assert.equal(r.status, 2, r.stderr);
    assert.ok(r.stderr.includes(MESSAGE), r.stderr);
  });
}
for (const [name, input] of Object.entries(allowed)) {
  test(`allowed: ${name}`, () => {
    const r = run(input);
    assert.equal(r.status, 0, r.stderr);
  });
}
