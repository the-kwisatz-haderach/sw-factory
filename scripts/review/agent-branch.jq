# The factory's own PRs, the ones review takes on and hands back
# (docs/factory-design.md §8): from an implementer ticket's `agent/issue-<n>`
# branch or a spec's integration branch `agent/spec-<n>`. A jq module, for
# the scripts that filter PRs: `jq -L "$here" 'include "agent-branch"; …'`.
# review.yml's gates and ticket-of can't include it, so
# scripts/test/review-agent-branch-contract.test.sh pins them to its prefixes.

# Whether a branch name is an agent branch.
def agent_branch: startswith("agent/issue-") or startswith("agent/spec-");

# Whether a PR (the pulls API's shape) is from an agent branch of <repo>
# itself, not a fork's branch of the same name.
def agent_pr($repo): (.head.ref | agent_branch) and .head.repo.full_name == $repo;
