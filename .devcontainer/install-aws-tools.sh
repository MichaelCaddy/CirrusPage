#!/usr/bin/env bash
# Installs the AWS CLI v2 and the AWS SAM CLI, which `npm run deploy` and the README's
# maintenance commands need. Skips any tool that is already installed.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

if ! command -v aws >/dev/null; then
  curl -sSL "https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip" -o "$tmp/awscli.zip"
  unzip -q "$tmp/awscli.zip" -d "$tmp/awscli"
  sudo "$tmp/awscli/aws/install"
fi

if ! command -v sam >/dev/null; then
  curl -sSL "https://github.com/aws/aws-sam-cli/releases/latest/download/aws-sam-cli-linux-x86_64.zip" -o "$tmp/sam.zip"
  unzip -q "$tmp/sam.zip" -d "$tmp/sam"
  sudo "$tmp/sam/install"
fi
