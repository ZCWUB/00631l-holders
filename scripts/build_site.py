"""把 data/ 的原始資料整理成網頁要的 web/data.json。

分割前的週：張數與人數都照集保原樣存（級距是以當時的股數劃分，換算不回來），
另外附上換算係數 f，讓前端把總張數、平均張數乘回分割後的單位、把價格除回去。
"""
from __future__ import annotations

import bisect
import json
import sys
from datetime import datetime, timedelta, timezone

from common import NAME, SPLITS, STOCK, WEB, check_week, load_prices, load_tdcc

TW = timezone(timedelta(hours=8))

# 集保的 15 個級距（股），最後一級沒有上限
LEVELS = [
    (1, 999), (1_000, 5_000), (5_001, 10_000), (10_001, 15_000), (15_001, 20_000),
    (20_001, 30_000), (30_001, 40_000), (40_001, 50_000), (50_001, 100_000),
    (100_001, 200_000), (200_001, 400_000), (400_001, 600_000), (600_001, 800_000),
    (800_001, 1_000_000), (1_000_001, None),
]


def factor(d: str) -> int:
    """d 這天的股數要乘多少才等於今天的單位。"""
    f = 1
    for sp in SPLITS:
        if d < sp["date"]:
            f *= sp["ratio"]
    return f


def main() -> int:
    store = load_tdcc()
    prices = load_prices()
    pdays = sorted(prices)
    weeks = []
    for d in sorted(store):
        lv = store[d]
        if (problem := check_week(lv)):
            print(f"{d} 略過：{problem}")
            continue
        # 集保日期偶爾不是交易日（或當天停止交易），取當天或之前最近的收盤價
        i = bisect.bisect_right(pdays, d) - 1
        close = prices[pdays[i]] if i >= 0 else None
        cd = pdays[i] if i >= 0 else None
        weeks.append({
            "d": d,
            "f": factor(d),
            "pf": factor(cd) if cd else 1,  # 價格的換算係數看的是成交日
            "tp": lv[17][0],
            "ts": lv[17][1],
            "adj": lv[16][1] if 16 in lv else 0,
            "p": [lv[k][0] for k in range(1, 16)],
            "s": [lv[k][1] for k in range(1, 16)],
            "c": close,
            "cd": cd,
        })
    if not weeks:
        print("沒有可用的週資料")
        return 1

    out = {
        "stock": STOCK,
        "name": NAME,
        "generated": datetime.now(TW).isoformat(timespec="minutes"),
        "splits": SPLITS,
        "levels": LEVELS,
        "weeks": weeks,
    }
    WEB.mkdir(exist_ok=True)
    path = WEB / "data.json"
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"寫入 {path.relative_to(WEB.parent)}：{len(weeks)} 週（{weeks[0]['d']} ～ {weeks[-1]['d']}），"
          f"{path.stat().st_size / 1024:.1f} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
