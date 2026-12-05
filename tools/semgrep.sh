#!/usr/bin/env bash
# Local security scan: community rulesets + project rules in semgrep-rules/.
# Usage: tools/semgrep.sh [extra semgrep args]   (needs `pip install semgrep` or `brew install semgrep`)
set -euo pipefail
cd "$(dirname "$0")/.."
exec semgrep scan \
  --config p/default --config p/rust --config p/typescript --config p/secrets \
  --config semgrep-rules/ \
  --exclude-rule rust.lang.security.args.args \
  --exclude-rule yaml.github-actions.security.github-actions-mutable-action-tag.github-actions-mutable-action-tag \
  --error --metrics=off "$@"

