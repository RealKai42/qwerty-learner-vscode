# Repository Workflow & Review Rules

All automated agents and contributors working on `RealKai42/qwerty-learner-vscode` MUST follow these rules strictly:

1. **No direct pushes to `master`**:
   - Always create a descriptive feature/fix branch and open a Pull Request against `master`.
   - Write Pull Request titles and descriptions in **Chinese**.
   - Never merge a Pull Request automatically — **only the repository owner (`RealKai42`) merges PRs**.

2. **No unauthorized releases**:
   - Never bump release versions, create version tags (`v*.*.*`), or trigger Marketplace / Open VSX / GitHub Releases without **explicit owner approval for that specific release**.

3. **Mandatory dual review on every PR**:
   - **Codex Review**: Trigger `@codex review` on the PR and resolve any valid findings before asking the owner to merge.
   - **Adversarial Subagent Review**: Run an independent adversarial code review subagent against the PR diff to catch regressions, broken links/badges, edge cases, and security/UX issues.
   - **CI Green**: `npm run check` (`typecheck`, `lint`, `test`, `build`) and the GitHub Actions CI workflow (including VSIX size and zero `.node` checks) must pass.
