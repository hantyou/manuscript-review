// Project identity across Git worktrees and symlinked folder spellings.
import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { resolveProject, listProjects } from "../core/store.mjs";
import { worktreeTag } from "../core/git.mjs";

process.env.MR_TOOLS_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "mr-identity-state-"));

const git = (cwd, ...args) => execFileSync(
  "git",
  ["-C", cwd, "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
  { encoding: "utf8" },
);

async function paperRepo() {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "mr-identity-"));
  const repo = path.join(base, "repo");
  await fs.mkdir(repo);
  git(repo, "init", "-q", "-b", "main");
  const nonce = Math.random().toString(36).slice(2);
  await fs.writeFile(path.join(repo, "root.tex"), `\\documentclass{article}\n\\begin{document}${nonce}\\end{document}\n`);
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "init");
  return { base, repo };
}

test("a linked worktree keeps its own review instead of the main folder's", async () => {
  const { base, repo } = await paperRepo();
  const wt = path.join(base, "paper-preview");
  git(repo, "worktree", "add", "-q", "-b", "preview", wt);

  const main = await resolveProject(repo, "root.tex");
  const copy = await resolveProject(wt, "root.tex");

  assert.notEqual(copy.id, main.id);
  assert.notEqual(copy.stateDir, main.stateDir);
  // Reopening either copy resolves to its own stable id and never throws.
  assert.equal((await resolveProject(repo, "root.tex")).id, main.id);
  assert.equal((await resolveProject(wt, "root.tex")).id, copy.id);
  assert.equal(listProjects().filter((p) => p.id === copy.id).length, 1);
});

test("a symlinked spelling of a folder resolves to the same review", async () => {
  const { base, repo } = await paperRepo();
  const alias = path.join(base, "alias");
  await fs.symlink(repo, alias, "dir");

  const direct = await resolveProject(repo, "root.tex");
  const viaLink = await resolveProject(alias, "root.tex");

  assert.equal(viaLink.id, direct.id);
  assert.equal(viaLink.dir, direct.dir);
});

test("a lone repository or submodule-style git file is not a worktree", async () => {
  const { repo } = await paperRepo();
  assert.equal(await worktreeTag(repo), null);

  const base = await fs.mkdtemp(path.join(os.tmpdir(), "mr-identity-"));
  const gitDir = path.join(base, "modules", "paper");
  const workTree = path.join(base, "paper");
  await fs.mkdir(workTree);
  await fs.mkdir(path.dirname(gitDir), { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", `--separate-git-dir=${gitDir}`, workTree], { encoding: "utf8" });
  assert.equal(await worktreeTag(workTree), null);
});
