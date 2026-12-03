"""抓集保戶股權分散表。

兩個來源，都是臺灣集中保管結算所：
1. 開放資料 getOD.ashx?id=1-5：只有最新一週，但是正式的資料集，格式穩定。
2. 官網查詢頁 smWeb/qryStock：可以選過去約一年的任一週，用來回補歷史與補缺週。

先拿 1，再用 2 補上查詢頁還列得出來、但我們沒有的週。任何一邊失敗都不影響另一邊。
"""
from __future__ import annotations

import html
import io
import csv
import re
import sys
import time

from common import STOCK, check_week, get, iso, load_tdcc, save_tdcc, session, to_float, to_int

OD_URL = "https://opendata.tdcc.com.tw/getOD.ashx?id=1-5"
QRY_URL = "https://www.tdcc.com.tw/portal/zh/smWeb/qryStock"


def from_opendata(sess) -> dict:
    r = get(sess, OD_URL, timeout=120)
    text = r.content.decode("utf-8-sig", errors="replace")
    out: dict = {}
    for row in csv.reader(io.StringIO(text)):
        if len(row) < 6 or row[1].strip() != STOCK:
            continue
        out.setdefault(iso(row[0]), {})[int(row[2])] = (to_int(row[3]), to_int(row[4]), to_float(row[5]))
    return out


def _token(text: str) -> str:
    m = re.search(r'name="SYNCHRONIZER_TOKEN" value="([^"]+)"', text)
    if not m:
        raise RuntimeError("查詢頁找不到 SYNCHRONIZER_TOKEN，頁面可能改版了")
    return m.group(1)


def _parse_table(text: str) -> dict:
    i = text.find("持股/單位數分級")
    if i < 0:
        return {}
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
        out[lv] = (to_int(cells[2]), to_int(cells[3]), to_float(cells[4]))
    if out and 16 not in out:
        out[16] = (0, 0, 0.0)
    return out


def from_portal(sess, have: set[str]) -> dict:
    r = get(sess, QRY_URL)
    tok = _token(r.text)
    fir = re.search(r'name="firDate" value="(\d+)"', r.text).group(1)
    dates = re.findall(r'<option value="(\d{8})"', r.text)
    todo = [d for d in dates if iso(d) not in have]
    print(f"查詢頁列出 {len(dates)} 週，需要補 {len(todo)} 週")
    out: dict = {}
    for d in todo:
        time.sleep(1.5)
        r = get(sess, QRY_URL, method="POST", data={
            "SYNCHRONIZER_TOKEN": tok,
            "SYNCHRONIZER_URI": "/portal/zh/smWeb/qryStock",
            "method": "submit",
            "firDate": fir,
            "scaDate": d,
            "sqlMethod": "StockNo",
            "stockNo": STOCK,
            "stockName": "",
        })
        tok = _token(r.text)
        rows = _parse_table(r.text)
        if rows:
            out[iso(d)] = rows
        else:
            print(f"  {iso(d)}：查無資料（可能停止交易）")
    return out


def main() -> int:
    store = load_tdcc()
    before = set(store)
    sess = session()
    ok = False

    for name, fn in (("開放資料", lambda: from_opendata(sess)),
                     ("查詢頁", lambda: from_portal(sess, set(store)))):
        try:
            got = fn()
        except Exception as e:  # 一邊壞掉不該拖垮另一邊
            print(f"[{name}] 失敗：{e!r}")
            continue
        ok = True
        for d, levels in sorted(got.items()):
            problem = check_week(levels)
            if problem:
                print(f"[{name}] {d} 略過：{problem}")
                continue
            if d in store and store[d] != levels:
                print(f"[{name}] {d} 與既有資料不同，以新抓到的為準")
            store[d] = levels

    added = sorted(set(store) - before)
    save_tdcc(store)
    print(f"共 {len(store)} 週，新增 {len(added)} 週{'：' + ', '.join(added) if added else ''}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
