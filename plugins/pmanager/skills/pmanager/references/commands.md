# Commands — the pm tool

All commands run from the orchestration repo root (any subdirectory works;
the tool finds the git root). Prefix every invocation with the absolute path
of this skill folder:

    bun run <skill-dir>/scripts/pm.ts <command> [args] [flags]

`<skill-dir>` is the directory containing this `references/` folder. On
Claude Code plugin installs it is `${CLAUDE_PLUGIN_ROOT}/skills/pmanager`;
on `npx skills` installs it is wherever the skill was copied. Below, `pm`
stands for that full prefix.

## Preflight

See SKILL.md Phase 0.

## Command table

| Command | When | Good result | On failure |
| :--- | :--- | :--- | :--- |
| `status [--json]` | Phase 0; status queries; before suggesting a task | exit 0; per epic: `slug type status title`, then `owner: session: tasks: updated:`, `repos: metric:`, blocked tasks, `next:` (the first ready task by milestone order, then priority, where a task counts as the strongest priority of the unfinished work that waits on it, so one that unblocks must work counts as must; `next: none (dependency errors, run pm check)` when the epic's dependencies are broken); sessions carry `[remote]` / `[remote-only]` / `[stale]`; each epic is read from its worktree, else its `pm/<slug>` branch when the checkout has not merged it (origin's when the local one is behind it), else the checkout, so a released epic shows its latest tracking state, and a row read from a branch carries `from: <ref>`; then `memo:` with the memo's hand-written sections (or `memo: absent`) | exit 2: not a git repo, say so; with no `docs/pm` (a cold start) it exits 0 and prints `memo: absent` |
| `next [--epic SLUG] [--limit N] [--json]` | "what's next", "what should I pick up"; the write-back's suggested next task (`--epic <slug>`) | exit 0; a `continue` block of in-progress tasks, then `ready (<shown> of <total>)` rows `rank epic/id title milestone priority`, with `unblocks <ids> (<priority>)` when the task gates stronger work and `owner: <name>` when assigned, then `not ready:` and `left out:` lines (draft, done and abandoned epics, and epics whose dependencies `check` rejects); approved and in-progress epics only, ranked by priority, where a task counts as the strongest priority of the unfinished work that waits on it and an own priority wins a tie, and inside one epic by milestone first, so each epic's first row is its `status` `next:`; top 10 unless `--limit N`; reads the same copies as `status`, never fetches and never writes; `--json` lists every ready task with its epic's session and copy | exit 2: `unknown epic <slug>` (take the slug from `status`); not a git repo |
| `board [--port N] [--no-open]` | the user asks to see the board: tell them to run it in their own terminal; it serves until Ctrl-C, so never run it yourself | prints `board: http://127.0.0.1:<port>/` and serves a read-only page that re-reads docs/pm every 3 s; exit 0 on Ctrl-C | exit 2: not a git repo; port in use (rerun with `--port N`, 0 picks a free one) |
| `check [--json] [--stale-days N] [--epic <slug>]` | Phase 6 before commit; every update run; after any hand edit; pass `--epic <slug>` during an epic's run so it reads that epic's worktree and runs the plan rules (E-REF-005) for that epic | exit 0, `OK: no findings` or warnings only | exit 1: fix each finding at its file, rerun; never commit with errors; never edit rendered regions by hand; exit 2 `unknown epic <slug>`: take the slug from `status` |
| `render [--epic <slug> --session ID]` | after writing or editing any epic/task/log file; after pulling `main`; during an epic's run pass `--epic <slug> --session <id>` so it writes in that epic's worktree | exit 0; prints rendered paths or `nothing to render` | never fails on valid input; if it writes something unexpected, run `check`; exit 1 `owned by …`: another session holds this epic; use your own id; if it may be the user's own earlier conversation (same harness, no id on your ledger), ask the user and on their confirmation pass that id with `--session <id>` (the refusal and `pm status` show it); `--force` only when the user wants to override someone else's claim |
| `render --migrate` | `check` reports `W-LEG-001` or `E-RND-004` on pre-tool documents | prints `migrated <path>` lines, then rendered paths | ask the user before running it on a repo with a hand-maintained INDEX; it rewrites files |
| `claim <slug> --harness NAME [--no-worktree]` | Phase 4, right after the user approves the epic and `epic.md` is written; also to pick up a released epic (no session on its `pm/<slug>` branch), whose files then come from that branch | exit 0; the epic's worktree is created at `<repo>-pm-<slug>` and named on the `worktree:` line, the epic files you wrote are moved there, and the branch is pushed; your own checkout keeps its branch, then `session: <id>` (keep it for --session) | exit 1 `owned by …`: stop, tell the user who owns it; exit 2: no remote, no epic file, or `worktree`: the sibling path is occupied, the branch is checked out elsewhere, or `git worktree add` failed — move it aside or pass `--no-worktree` |
| `claim <slug> --draft --title T --type TYPE --harness NAME [--distinct] [--no-worktree]` | Phase 1, after scoping: reserve the slug before research | exit 0; `<slug> reserved as draft by <harness> on pm/<slug>`, then `worktree: <path>` holding a stub epic (`status: draft`); nothing is written to your checkout, then `session: <id>` (keep it for --session) | exit 1: `owned by …` (someone holds the slug), `looks like existing work` (lists slug, status, title, owner; ask the user, then `--distinct` if it is different work), `released and unowned` (continue it with `pm claim <slug>`), `already exists here` (use update mode), or a local `pm/<slug>` branch exists; exit 2: no remote, bad `--type`, missing `--title`; exit 1 push failed (the draft commit stays on pm/<slug>; retry the printed git push); exit 2: worktree (the sibling path is unusable; rerun with --no-worktree), origin unreachable, a slug that is not kebab-case |
| `claim <slug> --takeover --harness NAME` | user explicitly asks to take over a stale claim | exit 0; plan changelog records the previous owner, then `session: <id>` (keep it for --session) | exit 1 `not stale`: refuse; the user must ask the owner to release |
| `release <slug> --harness NAME [--session ID] [--keep-worktree] [--abandon]` | user says "release …" or hands the epic to another session | exit 0; session cleared and pushed, then the worktree is removed (`worktree removed: <path>`); a worktree holding uncommitted work is kept and named instead, as is one released with `--keep-worktree`; with --abandon the epic is marked abandoned and its branch kept, so a dropped draft stops blocking look-alikes | exit 1 `owned by …, not your session`: only the owning session releases; if it may be the user's own earlier conversation (same harness, no id on your ledger), ask the user and on their confirmation rerun with `--session <id>` (the refusal and `pm status` show it); otherwise the owner must release, or the user asks for `claim --takeover` (stale) or `release --force` (a deliberate override of someone else's claim, recorded in the log and plan changelog). exit 1 `already unclaimed` (or `already abandoned` with --abandon); exit 2 no remote / no branch / `worktree` (the sibling path is unusable; move it aside) |
| `record <slug> --harness NAME [--session ID] --kind spec\|update -m MSG [--from FILE\|-]` | Phase 6 of a new epic: one call writes the bundle (sections opened by `<!-- pm:file <path> -->`, path relative to `docs/pm/`), the log entry, renders, checks, commits only `docs/pm/<slug>/`, its log entry, `INDEX.md` and the memo, and pushes `pm/<slug>` when claimed with a remote | exit 0; closing line `committed <sha7> on <branch>, pushed`, or `unpushed: no remote` / `unpushed: no claim` / `unpushed: origin unreachable` (unclaimed, origin configured but unreachable: committed on the checkout's current branch like no remote); also exit 0 for `not committed:` with reason not a git repository, staged changes outside docs/pm, or nothing to commit | exit 1: check errors (findings, then `not committed: check errors; fix the findings, then rerun without --from`), `<slug> is <problem>` (ownership), `not committed: <slug> is not claimed; run pm claim <slug> first` (origin reachable but unclaimed; nothing written, run `pm claim`, then rerun the same command with `--session <id>`), `push failed: <stderr>` followed by `retry with: git -C <target> push origin pm/<slug>`, git add/commit failure; exit 2: usage error, `cannot read <file>` (`--from`), bundle refused (nothing written: absolute or `..`/`.`/empty path segments, backslashes or control characters, `log/`, `INDEX.md`, `.local/`, other epics, non-`.md`, duplicates, empty sections, text before the first marker, unclosed code fence), or `unknown epic <slug>` |
| `project add <path\|url> [--id ID] [--name NAME]` | the user asks to register a repo the manager plans for | exit 0; `registered <id> (<url>)` or `already registered as <id>`, then `mapped <path>`, then `profiled <id> @ <sha>` when the checkout is here (its parts, their commands with roles, and links, in the project file's generated `## Parts` section) or `no profile: ...` naming `pm project refresh <id>`, then `files to commit:`; pm commits nothing, the user commits them | exit 1: the manager itself, a checkout with no origin, or an id taken by another repo (pass `--id`); exit 2: usage |
| `project refresh [<id>]` | after a registered repo's CI files, docs or config changed, or when research says a profile is stale | exit 0; per project `refreshed <id> @ <sha> (<n> parts)` or `<id>: <availability>, not refreshed`, then `files to commit:`; rewrites only the `## Parts` section, never Notes or the user's `image-registry:` frontmatter field (the registry host a GitLab `$CI_REGISTRY_IMAGE` resolves to); commits nothing | exit 2: unknown project id |
| `project list [--json]` | the user asks which projects the manager plans for | exit 0; one line per project: `id  name  url  availability` (`available`, `not mapped`, `missing <path>`, `origin mismatch <url>`), or `no projects registered` | never fails on valid input |
| `project discover [--json]` | only when the user asks to find or set up projects; never during planning | exit 0; one line per git repo beside the manager: `path  origin  state` (`new`, `registered as <id>`, `another checkout of <id>`, `no origin`); writes nothing | never fails on valid input |
| `handoff <slug> <task-id>` | user says "pick up T03", "brief for T02 of …" | exit 0; the brief on stdout — paste it to the executing agent or user, write nothing | exit 2 unknown epic/task: check `status` for the right ids |
| `verify <slug> <task-id> [--repo NAME\|PATH] [--since REF] [--files P]... [--limit N] [--json]` | Update mode, on every `done` claim, before checking any box | exit 0; header `verify: <slug> <id> · repos: … · since <date> (<sha>, <rule>)`, then each acceptance criterion with its evidence lines and a label (`evidence: N lines`, `no evidence in scope`, `needs measurement`, `already checked · …`), then `unattributed`, `scope`, `gaps`, `errors` | exit 2: unknown epic or task, bad `--limit`, unknown `--repo` name (lists known names), a `--repo` path outside a git repository, or a repeated `--repo` (leave it out to check every repo the epic lists) |
| `research <keyword>... [--path P]... [--repo NAME\|PATH]... [--limit N] [--budget N] [--full] [--no-gh] [--json]` | Phase 2, first thing; again with narrower keywords or paths per open question | exit 0; header `research: <repo> @ <sha> · keywords: … · paths: …`, then, when a keyword names a package some registered repo carries, a `deps:` block (each carrying repo's version, direct parent or `indirect`, file and line, `not read:` files pm cannot resolve, and `not checked:` repos), then for a registered repo a `parts:` block (each part's checks, release, deploy and do-not-run commands, the links, `(repo-wide)` for a repo whose root is not a part, and `stale:` when the repo's CI, docs or config changed since the profile; capped at about 1500 characters, never pruned), then `pruned: N lines (import …, data …, budget …)` when anything was cut, then `files`, `history`, `docs`, `memory`, `tests`, `gh` sections of `[source] fact` lines; a probe that failed prints one line (`gh: unavailable (not installed)`); several `--repo` print one such block per repo, in the order given, each with the full budget and the manager's `memory` lines only in the first (`--json`: an array) | exit 2, before any research: no keywords, bad `--limit`, `--budget` below 300, an unknown `--repo` name (lists known names), or a `--repo` path outside a git repository |

Always pass `--harness <name>` with your harness (`claude-code`, `pi`,
`codex`, `gemini-cli`, `copilot`); the default is only a guess.

`research` never writes; it works before `docs/pm` exists (cold start), where
its `memory` section is simply empty.

`research` prints about `--budget` estimated tokens (default 1500). It drops
import lines and data files (lockfiles, `*.jsonl`, `*.csv`, `dist/`,
`vendor/`, minified bundles) first, then keeps up to three lines per section
and fills the rest by rank. `--full` prints every probe line.

A claimed epic's documents live in a git worktree at `<repo>-pm-<slug>`, a
sibling of the orchestration repo: `claim` creates it, `release` removes it,
and `render --epic <slug> --session <id>` / `check --epic <slug>` act
inside it. You never `cd` for those commands, because the tool resolves the
worktree from git, but the Phase 6 commit is yours to run, so point git at
the worktree (`git -C`). Your own checkout keeps whatever branch it was on.
`--no-worktree` restores the old behaviour of switching the current
checkout; use it only when a worktree cannot be created.

`verify` never writes and runs only `git`: it inspects the files the task
names, commits mentioning the task id or epic slug, and the diff under those
paths since the task's `updated` date (in-progress or blocked tasks) or the
epic's `created` date; `--since REF` overrides the bound. Every URL in the
epic's `repos` list is resolved through `docs/pm/.local/repos.json`;
unmapped ones print under `gaps`.

## Update runs and hand edits

New epic: `pm record` (SKILL.md Phase 6). The manual order:

1. Write/modify epic, plan (hand-written parts only), tasks.
2. Write the run log entry: `docs/pm/log/YYYY-MM-DD-<slug>-<6 hex>.md` with
   frontmatter `date`, `epic`, `harness`, `kind` (`spec` | `update`) and one
   line of body. Do not edit the memo changelog.
3. `pm render --epic <slug> --session <id>`, then `pm check --epic <slug>`;
   fix findings; repeat until exit 0. Write every document inside the
   worktree `claim` named.
4. Commit in that worktree (`W` below is the path `claim` printed):
   `git -C W add docs/pm && git -C W commit docs/pm -m "docs(pm): <what>"`.
5. `git -C W push origin pm/<slug>` — the one push the skill may do.

## Rules the checker enforces

Structure E-STR-001…005, identity E-ID-001…003, references E-REF-001…005
(E-REF-005: a first-milestone task that no live task depends on and that has
no `standalone:` reason, while no task of the epic is or was in progress or
done and a later milestone has tasks; only `record` and `check --epic` report
it, for that epic),
parts E-PRT-001…003 and release links E-REL-001…002 (for the epic under work,
while unstarted, when its repos have a stored profile: a task with no `parts:`,
an unknown part id or a part in a repo the epic's `repos:` does not list, a part named with none of its checks (a command its
Makefile target runs also counts, and so does its release command as written,
in a task that depends on one naming its checks); a released part
changed with no task naming its release command, or no task naming the
consumer part that moves the release link's key, such as `image.tag`, after
the release; the same for a release whose rollout is in another registered
repo, such as a GitOps repo's `newTag`: a task that pushes the release tag
(none is needed when a branch push releases it, the merge being the release),
then a task in that repo's part moving the key after it, in at least one of
the places that set it; `no-release: <why>` on the epic turns the release rules
off), breaking changes E-BRK-001…002 (same gate as the part rules: a task
whose `breaks:` lists another registered repo must reach, through
`depends-on`, that repo's rollout after its release, or its change tasks
when it ships no release; tasks already after the break are never required;
an unknown id, a repo the epic's `repos:` does not list, or the task's own
repo is E-BRK-002), packages E-DEP-001 (for the epic under work, while unstarted: a task
moves a package to a version, and another registered repo checked out here
carries it below that version with no task of the epic in that repo;
a `dep-skip:` list item `"<repo>: <why>"` on the epic skips a repo, unless the
reason only says the scan or ticket did not name it),
rendered views E-RND-001…004, state E-ST-001…004, acceptance W-ACC-001 (an
unchecked acceptance or exit criterion with a taste word such as "nicer" or
"properly" and no number or command), history E-HIS-001 (a History line in
neither form) / W-HIS-002 (the last History status differs from
frontmatter), claims E-CLM-001 / W-CLM-001…002, legacy W-LEG-001, catalog E-PRJ-001 / W-PRJ-001…002
(a broken or duplicate project file; an active epic naming a repo the catalog
lacks; a stale `docs/pm/projects/INDEX.md`). Each
finding prints its fix. Passing means the documents conform; it does not
prove evidence, approval, or outcomes.
