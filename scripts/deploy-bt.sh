#!/usr/bin/env bash
# scripts/deploy-bt.sh
# 兼容旧入口：部署逻辑已合并到 deploy.sh，这里只做转发。
# 用法不变：cd /www/wwwroot/xyswzlxt && bash scripts/deploy-bt.sh
exec bash "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/deploy.sh" "$@"
