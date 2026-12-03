#!/usr/bin/env bash
# 把 data/ 的變動 commit 回 repo（給 GitHub Actions 用）。
# 集保官網只保留一年，舊的週只存在這個 repo 裡，所以抓到的東西都要存回去。
#   bash scripts/save_data.sh "commit 訊息"
set -u
cd "$(git rev-parse --show-toplevel)"
git add data
git diff --staged --quiet && exit 0
git commit -q -m "$1"
for i in 1 2 3; do
  git pull -q --rebase --autostash && git push -q && exit 0
  sleep 5
done
echo "推不上去（期間有別的 commit），資料下次再存"
