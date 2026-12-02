#!/usr/bin/env bash
# Merge new upstream Valetudo commits into this fork through a pull request.
# Run by .github/workflows/upstream-sync.yml; also runnable locally from a clone with DRY_RUN=1.
#
#   Up to date        -> nothing to do.
#   Open sync PR      -> merge newer upstream into its branch and push (conflicts: PR comment, job fails).
#   No open sync PR   -> branch SYNC_BRANCH from BASE, merge upstream, push, open the PR
#                        (conflicts: job fails with the files and the local commands in the summary,
#                        since issues are disabled on this fork).
#
# Env: UPSTREAM (owner/repo), UPSTREAM_URL (default: its GitHub URL), UPSTREAM_BRANCH, BASE, SYNC_BRANCH, REPO (owner/repo of this fork,
# for gh), GH_TOKEN (gh), DRY_RUN=1 (merge locally only: no push, no gh calls).
set -euo pipefail

UPSTREAM=${UPSTREAM:-Hypfer/Valetudo}
UPSTREAM_BRANCH=${UPSTREAM_BRANCH:-master}
BASE=${BASE:-ecovacs-x1-port}
SYNC_BRANCH=${SYNC_BRANCH:-sync/upstream-auto}
REPO=${REPO:-${GITHUB_REPOSITORY:-}}
DRY_RUN=${DRY_RUN:-}
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    SUMMARY=$GITHUB_STEP_SUMMARY
else
    SUMMARY=$(mktemp)
    trap 'cat "$SUMMARY"; rm -f "$SUMMARY"' EXIT
fi
UPSTREAM_URL=${UPSTREAM_URL:-https://github.com/$UPSTREAM.git}
UP_REF=refs/remotes/upstream-sync/$UPSTREAM_BRANCH

say() { printf '%s\n' "$*" >>"$SUMMARY"; }

if [ -z "$DRY_RUN" ] && [ -z "$REPO" ]; then
    echo "REPO (owner/repo) is not set" >&2
    exit 2
fi

git fetch --quiet --no-tags origin "+refs/heads/$BASE:refs/remotes/origin/$BASE"
git fetch --quiet --no-tags "$UPSTREAM_URL" "+refs/heads/$UPSTREAM_BRANCH:$UP_REF"
up_sha=$(git rev-parse "$UP_REF")

if git merge-base --is-ancestor "$up_sha" "refs/remotes/origin/$BASE"; then
    say "Up to date: \`$BASE\` already contains $UPSTREAM@${up_sha:0:8}."
    exit 0
fi

pr=""
if [ -z "$DRY_RUN" ]; then
    pr=$(gh pr list -R "$REPO" --head "$SYNC_BRANCH" --base "$BASE" --state open --json number --jq '.[0].number // empty')
fi

if [ -n "$pr" ]; then
    git fetch --quiet --no-tags origin "+refs/heads/$SYNC_BRANCH:refs/remotes/origin/$SYNC_BRANCH"
    start="refs/remotes/origin/$SYNC_BRANCH"
    if git merge-base --is-ancestor "$up_sha" "$start"; then
        say "Sync PR #$pr already has $UPSTREAM@${up_sha:0:8}; nothing new."
        exit 0
    fi
else
    start="refs/remotes/origin/$BASE"
fi

git checkout --quiet -B "$SYNC_BRANCH" "$start"
new=$(git rev-list --count "HEAD..$up_sha")
msg="Merge $UPSTREAM $UPSTREAM_BRANCH (${up_sha:0:8}) into $BASE"

if ! git merge --no-ff --no-edit -m "$msg" "$up_sha" >/dev/null 2>&1; then
    report=$(mktemp)
    {
        echo "## Upstream sync needs conflict resolution"
        echo
        echo "Merging $new new commits from $UPSTREAM \`$UPSTREAM_BRANCH\` (${up_sha:0:8}) conflicts in:"
        echo
        git diff --name-only --diff-filter=U | while IFS= read -r f; do printf -- '- `%s`\n' "$f"; done
        echo
        echo "Resolve locally:"
        echo
        echo '```sh'
        echo "git fetch origin && git fetch $UPSTREAM_URL $UPSTREAM_BRANCH"
        echo "git checkout -B $SYNC_BRANCH ${start#refs/remotes/}"
        echo "git merge --no-ff FETCH_HEAD   # fix the files above, then git commit"
        echo "git push origin $SYNC_BRANCH${pr:+   # updates PR #$pr}"
        echo '```'
    } >"$report"
    git merge --abort
    cat "$report" >>"$SUMMARY"
    if [ -n "$pr" ] && [ -z "$DRY_RUN" ]; then
        gh pr comment -R "$REPO" "$pr" --body-file "$report" >/dev/null || true
    fi
    rm -f "$report"
    exit 1
fi

if [ -n "$DRY_RUN" ]; then
    say "DRY_RUN: merged $new upstream commits cleanly onto $start (local branch $SYNC_BRANCH, not pushed)."
    exit 0
fi

if [ -n "$pr" ]; then
    git push --quiet origin "HEAD:refs/heads/$SYNC_BRANCH"
    say "Merged $new newer upstream commits into PR #$pr."
    exit 0
fi

# No open PR: a leftover branch from a closed PR is replaced.
git push --quiet --force origin "HEAD:refs/heads/$SYNC_BRANCH"
body=$(mktemp)
{
    echo "Automated merge of $new new commits from [$UPSTREAM](https://github.com/$UPSTREAM) \`$UPSTREAM_BRANCH\` (up to ${up_sha:0:8})."
    echo
    echo "Land it with **Create a merge commit**, not squash or rebase, so later syncs stay small."
    echo
    echo "<details><summary>Upstream commits</summary>"
    echo
    git log --no-merges --format='- %h %s' "refs/remotes/origin/$BASE..$up_sha" | head -n 100
    echo
    echo "</details>"
} >"$body"
url=$(gh pr create -R "$REPO" --base "$BASE" --head "$SYNC_BRANCH" \
    --title "Upstream sync: $UPSTREAM $UPSTREAM_BRANCH (${up_sha:0:8})" --body-file "$body")
rm -f "$body"
say "Opened $url with $new upstream commits."
