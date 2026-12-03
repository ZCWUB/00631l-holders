"""抓每個集保資料日的全市場收盤價，順便更新上市／上櫃名稱清單。

一個日期只要兩次請求：證交所 MI_INDEX（上市全部）與櫃買中心每日收盤行情（上櫃全部）。
集保日不是交易日時往前找最近的交易日（最多 7 天）。已經有價格檔的日期不會重抓。
"""
from __future__ import annotations

import csv
import sys
import time
from datetime import date, timedelta

from common import PRICE_DIR, get, load_names, save_names, session, tdcc_dates, to_float

TWSE = "https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX"
TPEX = "https://www.tpex.org.tw/web/stock/aftertrading/otc_quotes_no1430/stk_wn1430_result.php"


def twse_day(sess, d: date) -> dict[str, tuple[str, float | None]] | None:
    r = get(sess, TWSE, params={"date": d.strftime("%Y%m%d"), "type": "ALLBUT0999", "response": "json"})
    j = r.json()
    if j.get("stat") != "OK":
        return None
    for t in j.get("tables", []):
        f = t.get("fields") or []
        if "證券代號" in f and "收盤價" in f:
            ic, iname, iclose = f.index("證券代號"), f.index("證券名稱"), f.index("收盤價")
            rows = {row[ic].strip(): (row[iname].strip(), to_float(row[iclose])) for row in t.get("data", [])}
            return rows or None
    return None


def tpex_day(sess, d: date) -> dict[str, tuple[str, float | None]] | None:
    roc = f"{d.year - 1911}/{d.month:02d}/{d.day:02d}"
    r = get(sess, TPEX, params={"l": "zh-tw", "d": roc, "se": "EW", "o": "json"})
    j = r.json()
    for t in j.get("tables", []) or []:
        data = t.get("data") or []
        if data:
            return {row[0].strip(): (row[1].strip(), to_float(row[2])) for row in data}
    return None


def find_trading_day(fetch, sess, d: date, pause: float):
    for back in range(8):
        day = d - timedelta(days=back)
        if day.weekday() >= 5:
            continue
        got = fetch(sess, day)
        time.sleep(pause)
        if got:
            return day, got
    return None, None


def main() -> int:
    PRICE_DIR.mkdir(parents=True, exist_ok=True)
    names = load_names()
    todo = [d for d in tdcc_dates() if not (PRICE_DIR / f"{d}.csv").exists()]
    if not todo:
        print("價格都是最新的")
        return 0
    sess = session()
    sess.headers["Referer"] = "https://www.twse.com.tw/zh/trading/historical/mi-index.html"
    ok = True
    for d in todo:
        dd = date.fromisoformat(d)
        try:
            t1, a = find_trading_day(twse_day, sess, dd, 3.0)
            t2, b = find_trading_day(tpex_day, sess, dd, 1.0)
        except Exception as e:
            print(f"{d}：失敗 {e!r}")
            ok = False
            continue
        if not a or not b:
            print(f"{d}：找不到交易日資料（上市 {bool(a)}、上櫃 {bool(b)}），下次再試")
            ok = False
            continue
        with (PRICE_DIR / f"{d}.csv").open("w", encoding="utf-8", newline="") as f:
            w = csv.writer(f, lineterminator="\n")
            w.writerow(["code", "name", "market", "close", "trade_date"])
            for market, day, rows in (("上市", t1, a), ("上櫃", t2, b)):
                for code, (name, close) in sorted(rows.items()):
                    w.writerow([code, name, market, "" if close is None else f"{close:g}", day.isoformat()])
        # 名稱清單只用最新的日期更新，舊日期只補沒見過的代號（已下市的也留著）
        latest = d == max(tdcc_dates())
        for market, rows in (("上市", a), ("上櫃", b)):
            for code, (name, _) in rows.items():
                if latest or code not in names:
                    names[code] = (name, market)
        print(f"{d}：上市 {len(a)} 檔（{t1}）、上櫃 {len(b)} 檔（{t2}）")
    save_names(names)
    print(f"名稱清單 {len(names)} 檔")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
