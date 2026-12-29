// The commit rule inside git (#670): the real guardrails handler, the bash tool
// it registers, real bash and real git (COOP_TEST_DIST set by tests/run.sh).
// Only Pi's own tool factory is a stand-in: it runs bash with the environment the
// extension hands it, as Pi's does.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TMP = mkdtempSync(join(tmpdir(), "coop-gate-"));
process.env.COOP_ROOT = ROOT;
process.env.COOP_DIR = TMP; // the profile dir is TMP/.coop
process.env.PI_CODING_AGENT_DIR = join(TMP, "agent");
mkdirSync(process.env.PI_CODING_AGENT_DIR);
for (const name of Object.keys(process.env)) if (/^(GIT_|COOP_COMMIT_|COOP_NO_GUARDRAILS)/.test(name)) delete process.env[name];
Object.assign(process.env, { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(TMP, "gitconfig"), GIT_EDITOR: "true" });
writeFileSync(process.env.GIT_CONFIG_GLOBAL, "[user]\n\tname = t\n\temail = t@example.com\n[init]\n\tdefaultBranch = main\n[protocol \"file\"]\n\tallow = always\n[pull]\n\trebase = false\n[core]\n\tautocrlf = false\n");
const APPROVALS = join(TMP, ".coop", "commit-approvals");
const AUDIT = join(process.env.PI_CODING_AGENT_DIR, "guardrails-audit.jsonl");

const cg = await import(pathToFileURL(join(process.env.COOP_TEST_DIST, "coop-guardrails.mjs")).href);
let passed = 0;
async function t(name, fn) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (error) { console.error(`  ✗ ${name}\n${error.stack || error}`); process.exit(1); }
}

const posix = (p) => p.replace(/\\/g, "/");
/** git as a person runs it in their own terminal. */
const git = (dir, ...args) => {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
const put = (dir, file, text = `${Math.random()}\n`) => { mkdirSync(join(dir, file, ".."), { recursive: true }); writeFileSync(join(dir, file), text); };
let serial = 0;
/** A repository with a docs and a source commit, and whatever `staged` names in its index. */
function repo(...staged) {
  const dir = join(TMP, `r${++serial}`);
  mkdirSync(dir);
  git(dir, "init", "-q");
  put(dir, "docs/a.md"); put(dir, "src/app.py");
  git(dir, "add", "."); git(dir, "commit", "-qm", "base");
  for (const f of staged) { put(dir, f); git(dir, "add", f); }
  return dir;
}

/** One coop session in `cwd`: the handler decides, then the registered bash tool runs. */
async function session(cwd, { hasUI = true, confirm = false } = {}) {
  const handlers = {}, tools = {}, notes = [];
  const pi = {
    on: (e, h) => (handlers[e] = h), registerCommand() {}, registerTool: (d) => (tools[d.name] = d),
    getActiveTools: () => ["read", "bash", "edit", "write"], getSettings: () => ({}),
    exec: async (bin, args, o) => { const r = spawnSync(bin, args, { cwd: o?.cwd, encoding: "utf8" }); return { stdout: r.stdout, stderr: r.stderr, code: r.status }; },
  };
  const s = { confirm, asked: 0, pi, tools, notes };
  const answer = async () => { s.asked++; return s.confirm; };
  const ctx = { cwd, hasUI, ui: { confirm: answer, select: async (_t, options) => ((await answer()) ? options[0] : undefined), notify: (m) => notes.push(m), setStatus() {} } };
  if (cg.piModule) cg.piModule.load = async () => ({
    createBashToolDefinition: (dir, options = {}) => ({
      name: "bash", options,
      execute: async (_id, { command }, _signal, _update, toolCtx) => {
        const shell = { command, cwd: toolCtx?.cwd || dir, env: { ...process.env } };
        const spawned = options.spawnHook ? options.spawnHook(shell) : shell;
        s.lastEnv = spawned.env;
        const r = spawnSync("bash", ["-c", spawned.command], { cwd: spawned.cwd, env: spawned.env, encoding: "utf8", timeout: 60_000 });
        return { code: r.status, text: `${r.stdout}${r.stderr}` };
      },
    }),
  });
  cg.default(pi);
  await handlers.session_start?.({}, ctx);
  const plain = { execute: async (_id, { command }) => { const r = spawnSync("bash", ["-c", command], { cwd, encoding: "utf8" }); return { code: r.status, text: `${r.stdout}${r.stderr}` }; } };
  /** The whole path: { blocked } when the text gate stopped it, else what bash did. */
  s.bash = async (command, during) => {
    const toolCallId = `call-${++serial}`;
    const verdict = await handlers.tool_call({ toolName: "bash", toolCallId, input: { command } }, ctx);
    if (verdict?.block) return { blocked: verdict.reason, text: verdict.reason, code: 1 };
    during?.();
    return (tools.bash || plain).execute(toolCallId, { command }, undefined, undefined, ctx);
  };
  /** Past the text gate: only the hook decides. */
  s.shell = (command) => (tools.bash || plain).execute(`free-${++serial}`, { command }, undefined, undefined, ctx);
  s.tool = (toolName, input) => handlers.tool_call({ toolName, toolCallId: `call-${++serial}`, input }, ctx);
  return s;
}
const head = (dir) => git(dir, "rev-parse", "HEAD");
const approvalsLeft = () => (existsSync(APPROVALS) ? readdirSync(APPROVALS) : []);

const ISSUE = (B) => [`pushd ${B} && popd && git commit -m x`, `(cd ${B}; true); git commit -m x`, `cd ${B} & git commit -m x`];

await t("#670: a cd that does not carry over to the commit never commits source", async () => {
  const A = repo("src/app.py"), B = posix(repo("docs/a.md"));
  const s = await session(A);
  const before = head(A);
  assert.ok((await s.bash("git commit -m x")).blocked, "control: the text gate blocks the plain commit");
  for (const command of ISSUE(B)) {
    await s.bash(command);
    assert.equal(head(A), before, `source was committed by: ${command}`);
  }
});

await t("#670: the hook alone (no text gate) refuses the same commands, and says why in plain words", async () => {
  const A = repo("src/app.py"), B = posix(repo("docs/a.md"));
  const s = await session(A);
  const before = head(A);
  for (const command of ["git commit -m x", "git commit --no-verify -m x", ...ISSUE(B)]) {
    const r = await s.shell(command);
    assert.equal(head(A), before, command);
    assert.match(r.text, /never commit source.*src\/app\.py.*Ask the user/s, command);
  }
  assert.equal(git(A, "diff", "--cached", "--name-only"), "src/app.py", "what was staged stays staged");
  const row = readFileSync(AUDIT, "utf8").trim().split("\n").map((l) => JSON.parse(l)).pop();
  assert.deepEqual([row.kind, row.tool, row.decision, row.detail], ["commit-block", "git-hook", "blocked", "src/app.py"]);
});

await t("must deny: every way git can put new source on a branch, a tag or HEAD", async () => {
  const deny = {
    "commit -a": "git commit -qam x",
    "pathspec": "git commit -qm x -- src/app.py",
    "--amend": "git commit -q --amend -m y",
    "computed cd": "c=cd; $c . ; g=git; $g commit -m x",
    "subshell function": "f() (git commit -m x); f",
    "brace pathspec": "git commit -m x src/{app,}.py; git commit -m x src/app.py",
    "detached HEAD": "git checkout -q --detach && git commit -m x",
    "new branch": "git checkout -q -b topic && git commit -m x",
    "root commit": "git checkout -q --orphan fresh && git commit -m x",
    "update-ref": "git update-ref refs/heads/main $(git commit-tree -p HEAD -m x $(git write-tree))",
    "branch -f": "git branch new $(git commit-tree -p HEAD -m x $(git write-tree))",
    "tag, then reset to it": "git tag t $(git commit-tree -p HEAD -m x $(git write-tree)); git reset -q --hard t",
    "a remote-tracking name": "git update-ref refs/remotes/o/x $(git commit-tree -p HEAD -m x $(git write-tree)); git reset -q --hard o/x",
    "a stash commit": "git stash -q; git reset -q --hard stash@{0}",
    "another ref, then HEAD through it": "git update-ref refs/x/y $(git commit-tree -p HEAD -m x $(git write-tree)); git symbolic-ref HEAD refs/x/y; git reset -q --soft HEAD; git update-ref refs/heads/main HEAD",
    "fetch from this repository": "git fetch -q . $(git commit-tree -p HEAD -m x $(git write-tree)):refs/heads/y",
    "fetch from this repository by path": "git fetch -q \"$PWD\" $(git commit-tree -p HEAD -m x $(git write-tree)):refs/heads/y",
    "push into this repository": "git push -q . $(git commit-tree -p HEAD -m x $(git write-tree)):refs/heads/y",
    "fast-import": "printf 'commit refs/heads/main\\ncommitter t <t@e> 1 +0000\\ndata 1\\nxfrom refs/heads/main^0\\nM 100644 inline src/n.py\\ndata 2\\nh\\n\\n' | git fast-import --quiet",
    "filter-branch": "git stash -q; FILTER_BRANCH_SQUELCH_WARNING=1 git filter-branch -f --tree-filter 'echo z >src/z.py' HEAD",
    "rebase -x": "git stash -q; git rebase -x 'echo z >src/z.py; git add .; git commit -qm z' --root",
    "merge --no-ff of a local branch": "git stash -q; git merge -q --no-ff --no-edit side",
    "cherry-pick": "git stash -q; git cherry-pick side",
    "am": "git stash -q; git format-patch -1 --stdout side | git am -q",
  };
  for (const [name, command] of Object.entries(deny)) {
    // Without the hook each command must really commit source (the control); with it, never.
    for (const hooked of [false, true]) {
      const A = repo();
      git(A, "checkout", "-qb", "side"); put(A, "src/side.py"); git(A, "add", "."); git(A, "commit", "-qm", "side"); git(A, "checkout", "-q", "main");
      put(A, "docs/m.md"); git(A, "add", "."); git(A, "commit", "-qm", "m");
      put(A, "src/app.py"); git(A, "add", ".");
      const old = new Set(git(A, "rev-list", "--all").split("\n"));
      const s = await session(A);
      if (hooked) await s.shell(command); else spawnSync("bash", ["-c", command], { cwd: A });
      const detached = spawnSync("git", ["-C", A, "symbolic-ref", "-q", "HEAD"]).status !== 0;
      const made = git(A, "rev-list", ...(detached ? ["HEAD"] : []), "--branches", "--tags", "--remotes").split("\n").filter((c) => !old.has(c));
      const source = made.filter((c) => /^src\//m.test(git(A, "diff-tree", "-r", "--root", "-m", "--first-parent", "--no-commit-id", "--name-only", c)));
      assert.equal(source.length > 0, !hooked, `${hooked ? "with the hook" : "control"}, ${name}: ${command}`);
    }
  }
});

await t("must allow: docs commits, reads, and every move to commits that are already here or were fetched", async () => {
  const up = repo();
  put(up, "src/up.py"); git(up, "add", "."); git(up, "commit", "-qm", "up"); git(up, "tag", "-a", "v1", "-m", "v1");
  const allow = {
    "docs commit": ["echo d >>docs/a.md; git commit -qam docs"],
    "Markdown anywhere": ["echo d >src/README.md; git add .; git commit -qm docs"],
    "docs amend": ["echo d >>docs/a.md; git commit -qam docs; echo e >>docs/a.md; git commit -qa --amend -m docs2"],
    "docs in a detached HEAD": ["git checkout -q --detach; echo d >>docs/a.md; git commit -qam docs; git checkout -q main"],
    "first commit of a new docs repository": ["git init -q new; cd new; echo d >a.md; git add .; git commit -qm docs"],
    "empty commit": ["git commit -q --allow-empty -m x"],
    "reads": ["git log -1; git diff; git status; git show --stat"],
    "branches": ["git branch b1; git checkout -q -b b2; git switch -q -c b3; git branch -m b4; git branch -D b1; git checkout -q main"],
    "tags": ["git tag t1; git tag -a t2 -m t2; git tag -d t1"],
    "stash of docs": ["echo d >>docs/a.md; git stash -q; git stash pop -q"],
    "stash of source": ["echo d >>src/app.py; git stash -q; git stash pop -q"],
    "notes": ["git notes add -m n"],
    "reset and back": ["git branch -qD side; git reset -q --hard HEAD~1; git reset -q --hard ORIG_HEAD"],
    "a deleted branch put back": ["git branch -qD side; git checkout -q -b w; b=$(git rev-parse HEAD); git checkout -q main; git reset -q --hard HEAD~1; git branch -qD w; git checkout -q -b back $b"],
    "fast-forward merge": ["git reset -q --hard HEAD~1; git merge -q --ff-only side"],
    "merge that brings docs": ["git checkout -q -b d HEAD~1; echo d >docs/d.md; git add .; git commit -qm d; git merge -q --no-edit docs-side"],
    "worktree": ["git worktree add -q -b wt ../wt-$$; git worktree remove ../wt-$$"],
    "gc and pack-refs": ["git pack-refs --all; git gc -q"],
    "clone": [`git clone -q ${posix(up)} c1; git -C c1 log -1`],
    "clone --bare and --mirror": [`git clone -q --bare ${posix(up)} c2; git clone -q --mirror ${posix(up)} c3; git -C c2 log -1; git -C c3 log -1`],
    "shallow clone of one branch": [`git clone -q --depth 1 -b main file://${posix(up)} c4; git -C c4 log -1`],
    "fetch with tags": [`git remote add o ${posix(up)}; git fetch -q o; git checkout -q v1`],
    "fetch into a branch": [`git fetch -q ${posix(up)} main:pr; git checkout -q pr`],
    "pull, fast-forward": [`git clone -q ${posix(up)} c5; cd c5; git reset -q --hard HEAD~1; git pull -q`],
    "pull, true merge": [`git clone -q ${posix(up)} c6; cd c6; git reset -q --hard HEAD~1; echo d >docs/mine.md; git add .; git commit -qm mine; git pull -q --no-edit; test -f src/up.py`],
    "push": [`git clone -q --bare ${posix(up)} c7; git clone -q c7 c8; cd c8; echo d >docs/mine.md; git add .; git commit -qm mine; git push -q origin HEAD:main HEAD:other`],
    "rebase of a docs commit": ["git checkout -q -b d HEAD~1; echo d >docs/d.md; git add .; git commit -qm d; git rebase -q main"],
  };
  for (const [name, [command]] of Object.entries(allow)) {
    const A = repo();
    git(A, "checkout", "-qb", "side"); put(A, "src/side.py"); git(A, "add", "."); git(A, "commit", "-qm", "side");
    git(A, "checkout", "-qb", "docs-side", "main"); put(A, "docs/s.md"); git(A, "add", "."); git(A, "commit", "-qm", "s");
    git(A, "checkout", "-q", "side"); git(A, "checkout", "-qB", "main");
    const s = await session(A);
    const r = await s.shell(`set -e; ${command}`);
    assert.equal(r.code, 0, `${name}: ${r.text}`);
    assert.doesNotMatch(r.text, /coop guardrails/, name);
  }
});

await t("a person's yes lets that one commit through; the next one needs its own", async () => {
  const other = repo("src/app.py"), A = repo("docs/a.md");
  const s = await session(A, { confirm: true });
  // The text gate finds nothing staged yet, so it asks; the approval is bound to that repository.
  git(other, "reset", "-q");
  let before = head(other);
  const ok = await s.bash(`cd ${posix(other)} && ./stage.sh 2>/dev/null; git commit -qm yes`, () => {
    const [file] = approvalsLeft();
    const record = JSON.parse(readFileSync(join(APPROVALS, file), "utf8"));
    assert.equal(record.dir, posix(other), "bound to the folder the command names");
    assert.equal(Date.parse(record.expires_at) - Date.parse(record.created_at), 10 * 60_000);
    git(other, "add", ".");
  });
  assert.equal(ok.code, 0, ok.text);
  assert.equal(s.asked, 1);
  assert.notEqual(head(other), before, "the approved commit was made in the named repository");
  assert.deepEqual(approvalsLeft(), [], "the approval was used up");
  // Unnamed folder: bound to the call. One yes, two commits: the second is refused.
  put(other, "src/app.py"); git(other, "add", "."); put(other, "src/two.py");
  put(other, "again.sh", "git add src/two.py; git commit -qm two\n");
  before = head(other);
  const twice = await s.bash(`R=${posix(other)}; cd "$R" && git commit -qm one; sh again.sh`);
  assert.match(twice.text, /src\/two\.py/);
  assert.equal(git(other, "rev-list", "--count", `${before}..HEAD`), "1");
  assert.deepEqual(approvalsLeft(), []);
});

await t("a yes for one repository does not cover another, and a no records nothing", async () => {
  const A = repo("src/app.py"), B = repo();
  const s = await session(A, { confirm: true });
  const before = head(A);
  const r = await s.bash(`pushd ${posix(B)} && popd && git commit -m x`); // B has nothing staged: the gate asks about B
  assert.equal(s.asked, 1);
  assert.equal(head(A), before);
  assert.match(r.text, /never commit source/);
  assert.deepEqual(approvalsLeft(), [], "an unused approval ends with its call");
  s.confirm = false;
  assert.ok((await s.bash('cd "$R" && git commit -m x')).blocked);
  assert.deepEqual(approvalsLeft(), []);
});

await t("the client's instructions: the gate's yes also passes the hook, a hidden commit does not", async () => {
  const A = repo(".coop/rules/AGENTS.md");
  const s = await session(A, { confirm: true });
  let before = head(A);
  await s.shell("git commit -qm hidden");
  assert.equal(head(A), before);
  const r = await s.bash("git commit -qm rules");
  assert.equal(r.code, 0, r.text);
  assert.notEqual(head(A), before);
});

await t("a session cannot write its own approval, and a forged, stale or foreign one does not count", async () => {
  const A = repo("src/app.py");
  const s = await session(A, { confirm: true });
  for (const command of ["echo '{}' > ~/.coop/commit-approvals/x.json", "ls ~/.coop/Commit-Approvals", "COOP_COMMIT_CALL=x git commit -m x", "export COOP_COMMIT_GATE='{}'; git commit -m x"]) {
    assert.match((await s.bash(command)).blocked || "", /never approves its own commits/, command);
  }
  assert.match((await s.tool("write", { path: join(APPROVALS, "x.json"), content: "{}" })).reason, /never approves its own commits/);
  assert.match((await s.tool("powershell", { command: `Set-Content ${APPROVALS}\\x.json '{}'` })).reason, /never approves its own commits/);
  // Records that reach the folder some other way.
  const gate = await import(pathToFileURL(join(ROOT, "lib", "commit-gate.mjs")).href);
  const env = (callId) => ({ ...s.lastEnv, COOP_COMMIT_CALL: callId });
  await s.shell("true");
  const commit = (callId) => spawnSync("bash", ["-c", "git commit -qm x"], { cwd: A, env: env(callId), encoding: "utf8" }).status;
  const before = head(A), id = gate.newCallId(), minutes = (n) => Date.now() + n * 60_000;
  gate.recordApprovals(APPROVALS, id, [null]);
  assert.notEqual(commit(""), 0, "another call's approval");
  assert.notEqual(commit(gate.newCallId()), 0, "another call's approval, by id");
  gate.clearApprovals(APPROVALS, id);
  gate.recordApprovals(APPROVALS, id, [null], minutes(-11));
  assert.notEqual(commit(id), 0, "expired");
  gate.clearApprovals(APPROVALS, id);
  gate.recordApprovals(APPROVALS, id, [null], minutes(30));
  assert.notEqual(commit(id), 0, "from the future");
  gate.clearApprovals(APPROVALS, id);
  writeFileSync(join(APPROVALS, `${id}-0.json`), JSON.stringify({ schema_version: 1, dir: null, created_at: new Date().toISOString(), expires_at: new Date(minutes(600)).toISOString() }));
  assert.notEqual(commit(id), 0, "longer than an approval lasts");
  gate.clearApprovals(APPROVALS, id);
  gate.recordApprovals(APPROVALS, id, [repo()]);
  assert.notEqual(commit(id), 0, "for another repository");
  assert.equal(head(A), before);
  gate.clearApprovals(APPROVALS, id);
  gate.recordApprovals(APPROVALS, id, [A]);
  assert.equal(commit(id), 0, "control: a good one passes");
});

await t("the session's project file decides, as in the text gate: allowed globs pass, never-commit globs stay", async () => {
  const A = repo();
  put(A, ".coop/project.yml", "repositories:\n  main:\n    local_path: .\n    agent_allowed_to_commit: ['database/**']\n    agent_never_commit: ['docs/private/**']\n");
  git(A, "add", "."); git(A, "commit", "-qm", "contract");
  const s = await session(A);
  await s.shell("echo x >.coop/project.yml"); // an edit in the session changes nothing
  assert.equal((await s.shell("mkdir database; echo 1 >database/t.sql; git add database; git commit -qm sql")).code, 0);
  const before = head(A);
  await s.shell("mkdir docs/private; echo 1 >docs/private/p.md; git add docs; git commit -qm private");
  assert.equal(head(A), before);
  // A linked worktree is the same repository.
  assert.equal((await s.shell("git worktree add -q ../wt670; cd ../wt670; echo 2 >database/t.sql; git commit -qam sql")).code, 0);
});

await t("only the agent's bash calls carry the hook: a person's terminal and coop's own git calls do not", async () => {
  const A = repo("src/app.py");
  const s = await session(A);
  await s.shell("true");
  assert.equal(s.lastEnv.GIT_CONFIG_COUNT, "1");
  assert.equal(process.env.GIT_CONFIG_COUNT, undefined, "coop's own process is untouched");
  assert.equal((await s.pi.exec("git", ["-C", A, "commit", "-qm", "by sql_source"], {})).code, 0, "coop's own git call");
  put(A, "src/app.py"); git(A, "commit", "-qam", "by a person");
  assert.equal(existsSync(join(A, ".git", "hooks", "reference-transaction")), false);
  assert.doesNotMatch(readFileSync(join(A, ".git", "config"), "utf8"), /hooks/i, "nothing is written into the repository");
  // Settings already in the environment are kept.
  process.env.GIT_CONFIG_COUNT = "1"; process.env.GIT_CONFIG_KEY_0 = "alias.zz"; process.env.GIT_CONFIG_VALUE_0 = "version";
  try { assert.match((await s.shell("git zz && git config core.hooksPath")).text, /git version[\s\S]*lib\/git-hooks/); }
  finally { for (const n of ["COUNT", "KEY_0", "VALUE_0"]) delete process.env[`GIT_CONFIG_${n}`]; }
  process.env.COOP_NO_GUARDRAILS = "1";
  try { put(A, "src/app.py"); assert.equal((await s.shell("git commit -qam off")).code, 0, "guardrails off: no hook"); }
  finally { delete process.env.COOP_NO_GUARDRAILS; }
});

await t("the bash tool stays Pi's own, with the person's shell settings, and off when they turned it off", async () => {
  const s = await session(repo());
  assert.equal(s.tools.bash.defaultActive, true);
  const pi = { ...s.pi, getActiveTools: () => ["read", "powershell"], getSettings: () => ({ shellPath: "/opt/bash", shellCommandPrefix: "set -u" }) };
  const handlers = {};
  cg.default({ ...pi, on: (e, h) => (handlers[e] = h), registerTool: (d) => (pi.tool = d) });
  await handlers.session_start({}, { cwd: TMP, hasUI: false, ui: {} });
  assert.deepEqual(pi.tool.options, { shellPath: "/opt/bash", commandPrefix: "set -u" });
  assert.equal(pi.tool.defaultActive, false);
  // Pi that cannot give its bash tool: said once, and the text gate still works.
  const notes = [];
  cg.piModule.load = async () => { throw new Error("no"); };
  await handlers.session_start({}, { cwd: TMP, hasUI: true, ui: { notify: (m) => notes.push(m) } });
  assert.match(notes.join(), /could not add its commit check/);
});

await t("the repository's own hooks still run, from .git/hooks and from core.hooksPath", async () => {
  for (const folder of [".git/hooks", ".husky"]) {
    const A = repo();
    if (folder === ".husky") git(A, "config", "core.hooksPath", ".husky");
    for (const name of ["pre-commit", "commit-msg", "post-commit", "post-checkout", "reference-transaction"]) {
      put(A, `${folder}/${name}`, `#!/bin/sh\necho "own ${name} $1" >>"${posix(A)}/ran.txt"\n${name === "commit-msg" ? "grep -q bad \"$1\" && exit 1\n" : ""}${name === "reference-transaction" ? `cat >>"${posix(A)}/ran.txt"\n` : ""}exit 0\n`);
      chmodSync(join(A, folder, name), 0o755);
    }
    const s = await session(A);
    assert.equal((await s.shell("echo d >>docs/a.md; git commit -qam good; git checkout -q -b n")).code, 0);
    const ran = readFileSync(join(A, "ran.txt"), "utf8");
    for (const line of [/^own pre-commit/m, /^own commit-msg \S/m, /^own post-commit/m, /^own post-checkout [0-9a-f]+/m, /^own reference-transaction prepared\n\S+ \S+ \S+/m, /^own reference-transaction committed/m]) assert.match(ran, line, folder);
    const before = head(A);
    await s.shell("echo d >>docs/a.md; git commit -qam bad");
    assert.equal(head(A), before, `${folder}: the repository's own refusal holds`);
  }
});

await t("a check that cannot run stops the update instead of letting it pass", async () => {
  const A = repo("src/app.py");
  const s = await session(A);
  await s.shell("true");
  const before = head(A);
  for (const env of [{ COOP_COMMIT_GATE_NODE: join(TMP, "no-such-node") }, { COOP_COMMIT_GATE: "not json" }, { COOP_COMMIT_GATE: "null" }]) {
    assert.notEqual(spawnSync("git", ["commit", "-qm", "x"], { cwd: A, env: { ...s.lastEnv, ...env } }).status, 0);
    assert.equal(head(A), before);
  }
});

rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
console.log(`  ${passed} commit gate tests passed`);
