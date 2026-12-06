# Issue tracker: GitHub

Use GitHub Issues at `biehlio/learnharness` (`origin`) for work tracked in
this fork. Run `export GH_REPO=biehlio/learnharness` in the shell before
using the `gh` commands below so they target the fork.

Do not publish to `amosblomqvist/learnharness` (`upstream`) unless explicitly
asked. For upstream contributions, follow `CONTRIBUTING.md`.

## Conventions

- **Create an issue**: `gh issue create --title "..." --body "..."`. Use a heredoc for multi-line bodies.
- **Read an issue**: `gh issue view <number> --json number,title,body,labels,comments`.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments`. Use `--label` and `--state` filters as needed.
- **Make an issue a sub-issue**: `gh issue create --parent <parent> ...` or `gh issue edit <parent> --add-sub-issue <child>` (`gh` 2.94+). On older versions, use `gh api --method POST 'repos/{owner}/{repo}/issues/<parent>/sub_issues' -F sub_issue_id=<child-db-id>`. If sub-issues are unavailable, put `Part of #<parent>` at the top of the child body.
- **Blocking**: Use native GitHub issue dependencies: `gh issue create --blocked-by <n>,<n> ...` or `gh issue edit <child> --add-blocked-by <blocker>` (`gh` 2.94+). On older versions, use `gh api --method POST 'repos/{owner}/{repo}/issues/<child>/dependencies/blocked_by' -F issue_id=<blocker-db-id>`. To get an issue's numeric database ID (not its issue number or node ID), use `gh api 'repos/{owner}/{repo}/issues/<n>' --jq .id`. If dependencies are unavailable, put `Blocked by: #<n>, #<n>` at the top of the child body. A ticket is unblocked when every blocker is closed.
- **Count open blockers**: `gh api 'repos/{owner}/{repo}/issues/<n>' --jq .issue_dependencies_summary.blocked_by`. If using `gh issue view <n> --json blockedBy`, filter to open blockers with `--jq '[.blockedBy.nodes[] | select(.state == "OPEN")] | length'`.
- **Comment**: `gh issue comment <number> --body "..."`.
- **Apply or remove labels**: `gh issue edit <number> --add-label "..."` or `--remove-label "..."`.
- **Close**: Post the explanation with `gh issue comment <number> --body "..."`, then run `gh issue close <number>`. On an already-closed issue, `gh issue close --comment` can exit successfully without posting the comment.

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if the repo treats external PRs as feature requests.)_

When enabled, PRs follow the same triage states as issues. Read them with
`gh pr view <number>`, `gh pr view <number> --comments`, and `gh pr diff <number>`.
List external PRs with `gh api --paginate 'repos/{owner}/{repo}/pulls?state=open' --jq '.[] | select(.author_association | IN("OWNER","MEMBER","COLLABORATOR") | not)'`.
Use `gh pr comment`, `gh pr edit --add-label` or `--remove-label`, and `gh pr close`
for updates. GitHub shares one number space across issues and PRs; to resolve a
bare `#42`, try `gh pr view 42` and fall back to `gh issue view 42`.

## When a skill says "publish to the issue tracker"

Create a GitHub issue in the fork.

## When a skill says "fetch the relevant ticket"

Use the **Read an issue** command above.

## Wayfinding operations

- **Map**: One issue labeled `wayfinder:map`, with Notes, Decisions-so-far, and Fog in the body.
- **Child ticket**: Link as a GitHub sub-issue. If unavailable, add the child to a task list in the map and put `Part of #<map>` at the top of the child body. Use `wayfinder:<type>` labels (`research`, `prototype`, `grilling`, or `task`).
- **Blocking**: Use the dependency conventions above.
- **Frontier**: In map order, find the first open child with no assignee and no open blockers. List native sub-issues with `gh api --paginate 'repos/{owner}/{repo}/issues/<map>/sub_issues' --jq '.[] | select(.state == "open" and (.assignees | length) == 0 and .issue_dependencies_summary.blocked_by == 0) | "#\(.number) \(.title)"'`. For task-list children, check assignees and `Blocked by` lines on the listed issues.
- **Claim**: Run `gh issue edit <n> --add-assignee @me` as the session's first write.
- **Resolve**: Comment with the answer, close the ticket, and append a short summary and link to the map's Decisions-so-far.
