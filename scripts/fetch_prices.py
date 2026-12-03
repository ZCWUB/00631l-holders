"""抓證交所每日收盤價（STOCK_DAY，一次一個月）。

只抓集保資料涵蓋的月份。上上個月以前、已經有資料的月份視為完整不再重抓；
本月與上個月每次都重抓（月中抓的會不完整）。
"""
from __future__ import annotations

import sys
import time
from datetime import date

from common import STOCK, get, load_prices, load_tdcc, save_prices, session, to_float

URL = "https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY"


def months(start: date, end: date):
    y, m = start.year, start.month
    while (y, m) <= (end.year, end.month):
        yield y, m
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)


def main() -> int:
    tdcc = load_tdcc()
    if not tdcc:
        print("還沒有集保資料，先跑 fetch_tdcc.py")
        return 1
    prices = load_prices()
    have_months = {d[:7] for d in prices}
    first = date.fromisoformat(min(tdcc))
    today = date.today()
    recent = {f"{today.year:04d}-{today.month:02d}"}
    py, pm = (today.year - 1, 12) if today.month == 1 else (today.year, today.month - 1)
    recent.add(f"{py:04d}-{pm:02d}")

    sess = session()
    sess.headers["Referer"] = "https://www.twse.com.tw/zh/trading/historical/stock-day.html"
    fetched = 0
    for y, m in months(date(first.year, first.month, 1), today):
        key = f"{y:04d}-{m:02d}"
        if key in have_months and key not in recent:
            continue
        if fetched:
            time.sleep(3)  # 證交所對連續請求很敏感
        r = get(sess, URL, params={"date": f"{y}{m:02d}01", "stockNo": STOCK, "response": "json"})
        fetched += 1
        j = r.json()
        if j.get("stat") != "OK":
            print(f"{key}：{j.get('stat')}")
            continue
        n = 0
        for row in j.get("data", []):
            roc_y, mm, dd = row[0].split("/")
            close = to_float(row[6])
            if close > 0:
                prices[f"{int(roc_y) + 1911:04d}-{mm}-{dd}"] = close
                n += 1
        print(f"{key}：{n} 個交易日")
    save_prices(prices)
    print(f"共 {len(prices)} 個交易日，本次查詢 {fetched} 個月")
    return 0


if __name__ == "__main__":
    sys.exit(main())
