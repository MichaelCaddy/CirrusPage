#!/usr/bin/env bash
# Installs the AWS CLI v2 and the AWS SAM CLI, which `npm run deploy` and the README's
# maintenance commands need. Skips any tool that is already installed. Downloads go to a
# temporary folder, never the project, so the installers can't end up in git.
set -euo pipefail

# AWS names the same chips differently for each tool.
case "$(uname -m)" in
  x86_64 | amd64) awscli_arch=x86_64; sam_arch=x86_64 ;;
  aarch64 | arm64) awscli_arch=aarch64; sam_arch=arm64 ;;
  *) echo "Skipping the AWS tools: no installers for $(uname -m). Install them yourself to deploy." >&2; exit 0 ;;
esac

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

if ! command -v aws >/dev/null; then
  curl -sSL "https://awscli.amazonaws.com/awscli-exe-linux-${awscli_arch}.zip" -o "$tmp/awscli.zip"
  unzip -q "$tmp/awscli.zip" -d "$tmp/awscli"
  sudo "$tmp/awscli/aws/install"
fi

if ! command -v sam >/dev/null; then
  curl -sSL "https://github.com/aws/aws-sam-cli/releases/latest/download/aws-sam-cli-linux-${sam_arch}.zip" -o "$tmp/sam.zip"
  unzip -q "$tmp/sam.zip" -d "$tmp/sam"
  sudo "$tmp/sam/install"
fi
