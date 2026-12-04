#!/bin/sh
set -eu

extra=$(git ls-files -- '*.md' ':(top,exclude)README.md' ':(top,exclude)AGENTS.md')
if [ -n "$extra" ]; then
  printf 'Unexpected tracked Markdown:\n%s\n' "$extra" >&2
  exit 1
fi
