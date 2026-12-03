"""抓集保戶股權分散表（臺灣集中保管結算所）。

  python fetch_tdcc.py                 抓最新一週：開放資料一次給全部股票
  python fetch_tdcc.py --backfill 20   另外花最多 20 分鐘，替還沒有一年歷史的股票回補

最新一週只有開放資料（getOD.ashx?id=1-5）能一次拿到全部股票；更早的週只能用官網查詢頁
（smWeb/qryStock）一檔一週地查，最多回查約一年。所以回補是排隊慢慢做的：
watchlist.txt 裡的代號優先，其餘依集保人數由多到少。每完成一檔記在 backfill.json，不再重查。
"""
from __future__ import annotations

import argparse
import csv
import html
import io
import re
import sys
import time
from datetime import date

from common import (
    BACKFILL_JSON, check_week, get, iso, levels_to_row, load_json, load_names, load_watchlist,
    load_week, save_json, save_week, session, tdcc_dates, to_int,
)

OD_URL = "https://opendata.tdcc.com.tw/getOD.ashx?id=1-5"
QRY_URL = "https://www.tdcc.com.tw/portal/zh/smWeb/qryStock"


# ---------- 最新一週（全部股票） ----------

def fetch_latest(sess) -> int:
    r = get(sess, OD_URL, timeout=120)
    text = r.content.decode("utf-8-sig", errors="replace")
    weeks: dict[str, dict[str, dict]] = {}
    for row in csv.reader(io.StringIO(text)):
        if len(row) < 6 or not row[2].strip().isdigit():
            continue
        d, code = iso(row[0]), row[1].strip().upper()
        weeks.setdefault(d, {}).setdefault(code, {})[int(row[2])] = (to_int(row[3]), to_int(row[4]))
    for d, codes in weeks.items():
        rows = load_week(d)
        before = len(rows)
        bad = 0
        for code, lv in codes.items():
            if check_week(lv):
                bad += 1
                continue
            rows[code] = levels_to_row(lv)
        save_week(d, rows)
        print(f"[開放資料] {d}：{len(codes)} 檔，加總不符略過 {bad} 檔，檔案內 {before} → {len(rows)} 檔")
    return len(weeks)


# ---------- 回補（官網查詢頁，一檔一週） ----------

class Portal:
    def __init__(self, sess):
        self.sess = sess
        self.refresh()

    def refresh(self):
        r = get(self.sess, QRY_URL)
        self.tok = self._token(r.text)
        self.fir = re.search(r'name="firDate" value="(\d+)"', r.text).group(1)
        self.dates = [iso(d) for d in re.findall(r'<option value="(\d{8})"', r.text)]

    @staticmethod
    def _token(text: str) -> str:
        m = re.search(r'name="SYNCHRONIZER_TOKEN" value="([^"]+)"', text)
        if not m:
            raise RuntimeError("查詢頁找不到 SYNCHRONIZER_TOKEN，頁面可能改版了")
        return m.group(1)

    def query(self, code: str, d: str) -> dict | None:
        r = get(self.sess, QRY_URL, method="POST", data={
            "SYNCHRONIZER_TOKEN": self.tok,
            "SYNCHRONIZER_URI": "/portal/zh/smWeb/qryStock",
            "method": "submit",
            "firDate": self.fir,
            "scaDate": d.replace("-", ""),
            "sqlMethod": "StockNo",
            "stockNo": code,
            "stockName": "",
        })
        try:
            self.tok = self._token(r.text)
        except RuntimeError:
            self.refresh()
        return parse_table(r.text)


def parse_table(text: str) -> dict | None:
    i = text.find("持股/單位數分級")
    if i < 0:
        return None
    j = text.find("</table>", i)
    out: dict = {}
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", text[i:j], re.S):
        cells = [html.unescape(re.sub(r"<[^>]+>", "", c)).strip()
                 for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)]
        if len(cells) < 5:
            continue
        label = cells[1].replace("　", "").replace(" ", "")
        if "合計" in label:
            lv = 17
        elif "差異數" in label:
            lv = 16
        else:
            lv = int(cells[0])
        out[lv] = (to_int(cells[2]), to_int(cells[3]))
    return out or None


def backfill(sess, minutes: float) -> None:
    names = load_names()
    done: dict[str, str] = load_json(BACKFILL_JSON, {})
    dates = tdcc_dates()
    if not dates:
        print("還沒有任何集保資料，先抓最新一週")
        return
    latest = load_week(dates[-1])
    # 排隊順序：watchlist → 其餘上市櫃依最新集保人數由多到少
    universe = [c for c in latest if c in names]
    universe.sort(key=lambda c: -latest[c][0])
    queue = [c for c in dict.fromkeys(load_watchlist() + universe) if c in latest and c not in done]
    if not queue:
        print("[回補] 全部都補完了")
        return

    portal = Portal(sess)
    weeks: dict[str, dict] = {}  # 延遲載入、批次寫回
    dirty: set[str] = set()

    def week(d):
        if d not in weeks:
            weeks[d] = load_week(d)
        return weeks[d]

    def flush():
        for d in sorted(dirty):
            save_week(d, weeks[d])
        dirty.clear()
        save_json(BACKFILL_JSON, done)

    deadline = time.monotonic() + minutes * 60
    fails = 0
    n_codes = n_req = n_rows = 0
    print(f"[回補] 佇列 {len(queue)} 檔，查詢頁可查 {len(portal.dates)} 週，預算 {minutes:g} 分鐘")
    for code in queue:
        if time.monotonic() > deadline:
            break
        todo = [d for d in portal.dates if code not in week(d)]
        complete = True
        for d in todo:
            if time.monotonic() > deadline + 120:  # 一檔做到一半超時就先停，下次再接著補
                complete = False
                break
            time.sleep(0.8)
            try:
                lv = portal.query(code, d)
                fails = 0
            except Exception as e:
                fails += 1
                print(f"  {code} {d} 失敗：{e!r}")
                complete = False
                if fails >= 5:
                    print("[回補] 連續失敗 5 次，這次先停")
                    flush()
                    return
                continue
            n_req += 1
            if lv and not check_week(lv):
                week(d)[code] = levels_to_row(lv)
                dirty.add(d)
                n_rows += 1
        if complete:
            done[code] = date.today().isoformat()
            n_codes += 1
            name = names.get(code, ("", ""))[0]
            print(f"  {code} {name}：查 {len(todo)} 週")
        if n_codes and n_codes % 10 == 0:
            flush()
    flush()
    left = len([c for c in queue if c not in done])
    print(f"[回補] 本次補完 {n_codes} 檔，查詢 {n_req} 次，寫入 {n_rows} 筆；佇列還剩 {left} 檔")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--backfill", type=float, default=0, help="回補最多幾分鐘（0 = 不回補）")
    ap.add_argument("--no-latest", action="store_true", help="不抓最新一週")
    args = ap.parse_args()
    sess = session()
    ok = True
    if not args.no_latest:
        try:
            fetch_latest(sess)
        except Exception as e:
            print(f"[開放資料] 失敗：{e!r}")
            ok = False
    if args.backfill > 0:
        try:
            backfill(sess, args.backfill)
        except Exception as e:
            print(f"[回補] 失敗：{e!r}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
