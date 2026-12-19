#!/usr/bin/env node
// PreToolUse hook: refuse agent changes to locked files (journeys, surface, contracts, budgets, CI, owners).
// Reads the hook JSON on stdin. Exit 0 allows the tool call. Exit 2 refuses it; stderr goes to the agent.
// No dependencies. Test: node --test test/lock/lock.test.mjs
import { readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const MESSAGE = "Locked: ask the owner for approval of this journey, contract or surface change.";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

// Directories: everything below them is locked.
const LOCKED_DIRS = ["test/journeys", "test/surface", "test/contracts", "test/lock", ".github", ".claude/hooks"];
// Files: exact repository paths.
const LOCKED_FILES = [".claude/settings.json"];
// Commands that record or regenerate approved behavior.
const LOCKED_COMMANDS = [/\bjourney\s+record\b/, /\bsurface\b.*\s--write\b/, /\bUPDATE_GOLDEN\b/];
// Commands that change the files they name.
const WRITERS = new Set(["cp", "mv", "rm", "rmdir", "tee", "truncate", "touch", "ln", "install", "dd", "chmod", "unlink"]);
const GIT_WRITERS = new Set(["rm", "mv", "checkout", "restore", "apply", "am"]);

function repoPath(file, cwd) {
  if (typeof file !== "string" || file === "") return null;
  const unquoted = file.replace(/^['"]|['"]$/g, "");
  const absolute = isAbsolute(unquoted) ? unquoted : resolve(cwd || ROOT, unquoted);
  const rel = relative(ROOT, absolute).split(sep).join("/");
  if (rel === "" || rel.startsWith("../") || rel === ".." || isAbsolute(rel)) return rel === "" ? "" : null;
  return rel;
}

function isLocked(rel) {
  if (rel === null) return false;
  if (rel.split("/").pop() === "CODEOWNERS") return true;
  if (/^test\/budget/.test(rel)) return true;
  if (LOCKED_FILES.includes(rel)) return true;
  return LOCKED_DIRS.some((dir) => rel === dir || rel.startsWith(dir + "/"));
}

// A removed or moved parent directory takes the locked files with it.
function containsLocked(rel) {
  if (rel === null) return false;
  if (rel === "" || rel === ".") return true;
  return [...LOCKED_DIRS, ...LOCKED_FILES, "test/budget", "CODEOWNERS"].some((p) => p.startsWith(rel + "/"));
}

function words(segment) {
  return (segment.match(/"[^"]*"|'[^']*'|\S+/g) || []).map((w) => w.replace(/^['"]|['"]$/g, ""));
}

function commandTarget(command, cwd) {
  for (const pattern of LOCKED_COMMANDS) if (pattern.test(command)) return command.match(pattern)[0];
  // Redirections: > file, >> file, >| file, &> file, 2> file.
  for (const m of command.matchAll(/(?:^|[^<>&|0-9])(?:[0-9]*|&)>{1,2}\|?\s*("[^"]*"|'[^']*'|[^\s;&|()<>]+)/g)) {
    const rel = repoPath(m[1], cwd);
    if (isLocked(rel)) return rel;
  }
  for (const segment of command.split(/&&|\|\||[;|\n()]/)) {
    let w = words(segment);
    while (w.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0]) || ["sudo", "env", "command", "exec", "xargs"].includes(w[0]))) w = w.slice(1);
    if (!w.length) continue;
    const name = w[0].split("/").pop();
    let args = w.slice(1);
    let writes = WRITERS.has(name);
    let removes = ["rm", "rmdir", "mv", "unlink"].includes(name);
    if (["sed", "perl"].includes(name)) writes = args.some((a) => /^-[^-]*i/.test(a) || a.startsWith("--in-place"));
    if (name === "git") {
      const sub = args.find((a) => !a.startsWith("-"));
      writes = GIT_WRITERS.has(sub);
      removes = ["rm", "mv"].includes(sub);
      args = args.slice(args.indexOf(sub) + 1);
    }
    if (!writes) continue;
    let targets = args.filter((a) => !a.startsWith("-"));
    // cp, ln and install change only their last argument; dd only its of= file.
    if (["cp", "ln", "install"].includes(name)) targets = targets.slice(-1);
    if (name === "dd") targets = targets.filter((a) => a.startsWith("of="));
    for (const arg of targets) {
      const rel = repoPath(arg.replace(/^of=/, ""), cwd);
      if (isLocked(rel) || (removes && containsLocked(rel))) return rel;
    }
  }
  return null;
}

function refusal(input) {
  const tool = input.tool_name;
  const args = input.tool_input || {};
  const cwd = input.cwd;
  if (["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(tool)) {
    const rel = repoPath(args.file_path || args.notebook_path, cwd);
    return isLocked(rel) ? rel : null;
  }
  if (tool === "Bash") return commandTarget(String(args.command || ""), cwd);
  return null;
}

let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  process.stderr.write(MESSAGE + "\nThe lock hook could not read its input.\n");
  process.exit(2);
}
const target = refusal(input);
if (target !== null) {
  process.stderr.write(`${MESSAGE}\nLocked path or command: ${target}\n`);
  process.exit(2);
}
process.exit(0);
