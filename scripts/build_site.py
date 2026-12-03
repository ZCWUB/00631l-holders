"""把 data/ 整理成網頁要的檔案：

  web/index.json      搜尋清單：全部上市櫃股票的代號、名稱、市場、最新集保人數、週增減、週數
  web/s/<代號>.json    每檔一個檔，打開哪檔才下載哪檔（一年約 16 KB）

分割／減資：級距是依「當時持有的股數」劃分的，股本一變就前後不能比。
splits.json 有手動指定的就用；沒有的話自動偵測——集保總股數一週內大增或大減，
而且股價反方向變動差不多的倍數，就視為股本變動。ETF 的總股數會被申購贖回影響，
比例改用股價推估；一般股票直接用總股數的比例。
"""
from __future__ import annotations

import json
import shutil
import sys
from datetime import datetime, timedelta, timezone

from common import (
    BACKFILL_JSON, DEFAULT_STOCK, SPLITS_JSON, WEB, load_json, load_names, load_prices,
    load_watchlist, load_week, tdcc_dates,
)

TW = timezone(timedelta(hours=8))

# 集保的 15 個級距（股），最後一級沒有上限
LEVELS = [
    (1, 999), (1_000, 5_000), (5_001, 10_000), (10_001, 15_000), (15_001, 20_000),
    (20_001, 30_000), (30_001, 40_000), (40_001, 50_000), (50_001, 100_000),
    (100_001, 200_000), (200_001, 400_000), (400_001, 600_000), (600_001, 800_000),
    (800_001, 1_000_000), (1_000_001, None),
]


def snap(x: float) -> float:
    """股價推估的比例貼齊整數倍（1 拆 4、4 合 1）；貼不上就保留兩位小數。"""
    if x >= 1:
        n = round(x)
        return n if n >= 2 and abs(x / n - 1) < 0.12 else round(x, 2)
    n = round(1 / x)
    return round(1 / n, 6) if n >= 2 and abs((1 / x) / n - 1) < 0.12 else round(x, 4)


def detect_breaks(code, recs, close_of, trade_of, overrides):
    if code in overrides:
        return [{"date": o["date"], "ratio": o["ratio"], "est": False} for o in overrides[code]]
    out = []
    for (da, ra), (db, rb) in zip(recs, recs[1:]):
        if ra[1] <= 0:
            continue
        r = rb[1] / ra[1]
        if 0.74 < r < 1.35:
            continue
        ca, cb = close_of(da), close_of(db)
        if not ca or not cb or not (0.75 <= r * cb / ca <= 1.33):
            continue
        ratio = snap(ca / cb) if code.startswith("00") else round(r, 4)
        out.append({"date": trade_of(db) or db, "ratio": ratio, "est": True})
    return out


def main() -> int:
    names = load_names()
    dates = tdcc_dates()
    if not dates or not names:
        print("沒有集保資料或名稱清單，先跑 fetch_tdcc.py 與 fetch_prices.py")
        return 1
    weeks = {d: load_week(d) for d in dates}
    prices = {d: load_prices(d) for d in dates}
    overrides = load_json(SPLITS_JSON, {})
    done = load_json(BACKFILL_JSON, {})
    latest = weeks[dates[-1]]

    universe = [c for c in names if any(c in weeks[d] for d in dates)]
    queue = [c for c in dict.fromkeys(load_watchlist() + sorted((c for c in latest if c in names), key=lambda c: -latest[c][0]))
             if c in latest and c not in done]
    qpos = {c: i + 1 for i, c in enumerate(queue)}

    out_dir = WEB / "s"
    shutil.rmtree(out_dir, ignore_errors=True)
    out_dir.mkdir(parents=True)
    generated = datetime.now(TW).isoformat(timespec="minutes")
    index = []
    total_bytes = 0
    n_breaks = 0
    for code in universe:
        recs = [(d, weeks[d][code]) for d in dates if code in weeks[d]]

        def close_of(d, code=code):
            p = prices[d].get(code)
            return float(p["close"]) if p and p["close"] else None

        def trade_of(d, code=code):
            p = prices[d].get(code)
            return p["trade_date"] if p else None

        breaks = detect_breaks(code, recs, close_of, trade_of, overrides)
        n_breaks += bool(breaks)

        def factor(day):
            f = 1.0
            for b in breaks:
                if day and day < b["date"]:
                    f *= b["ratio"]
            return round(f, 6)

        ws = []
        for d, row in recs:
            cd = trade_of(d)
            ws.append({
                "d": d, "f": factor(d), "pf": factor(cd) if cd else 1,
                "tp": row[0], "ts": row[1], "adj": row[2],
                "p": row[3:18], "s": row[18:33],
                "c": close_of(d), "cd": cd,
            })
        name, market = names[code]
        doc = {
            "stock": code, "name": name, "market": market, "generated": generated,
            "splits": breaks, "levels": LEVELS, "weeks": ws,
            "backfill": {"done": code in done, "pos": qpos.get(code)},
        }
        body = json.dumps(doc, ensure_ascii=False, separators=(",", ":"))
        (out_dir / f"{code}.json").write_text(body, encoding="utf-8")
        total_bytes += len(body.encode())
        last = recs[-1][1]
        prev = recs[-2][1] if len(recs) > 1 else None
        index.append([code, name, market, last[0], last[0] - prev[0] if prev else None, len(recs)])

    index.sort(key=lambda x: -x[3])
    (WEB / "index.json").write_text(json.dumps({
        "generated": generated, "latest": dates[-1], "default": DEFAULT_STOCK, "stocks": index,
    }, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (WEB / "data.json").unlink(missing_ok=True)  # 舊版單檔，留著會誤導
    full = sum(1 for x in index if x[5] >= len(dates) - 2)
    print(f"寫入 {len(index)} 檔股票（{dates[0]} ～ {dates[-1]}，共 {len(dates)} 週）：一年完整的 {full} 檔，"
          f"有股本變動的 {n_breaks} 檔；個股檔共 {total_bytes / 1e6:.1f} MB，"
          f"平均 {total_bytes / max(1, len(index)) / 1024:.1f} KB；index.json {(WEB / 'index.json').stat().st_size / 1024:.0f} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
