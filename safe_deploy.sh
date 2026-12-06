#!/usr/bin/env bash
# Legacy compatibility shim forwarding to canonical deploy/safe_deploy.sh
set -euo pipefail
exec bash "$(cd "$(dirname "$0")" && pwd)/deploy/safe_deploy.sh" "$@"
