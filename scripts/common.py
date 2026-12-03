"""共用設定與小工具。

資料放法（都在 data/ 底下）：
  tdcc/YYYY-MM-DD.csv   一週一檔、全部股票一列一檔：code,tp,ts,adj,p1..p15,s1..s15
                        tp/ts 是合計人數／股數，adj 是差異數調整股數，p/s 是 15 個級距的人數／股數
  price/YYYY-MM-DD.csv  同一個集保日的收盤價：code,name,market,close,trade_date
  names.csv             上市／上櫃清單（每次抓價格時更新）：code,name,market
  splits.json           手動指定的分割比例（自動偵測不準時用）
  watchlist.txt         優先回補一年歷史的代號
  backfill.json         已經回補完的代號 → 完成日
"""
from __future__ import annotations

import csv
import json
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
WEB = ROOT / "web"
TDCC_DIR = DATA / "tdcc"
PRICE_DIR = DATA / "price"
NAMES_CSV = DATA / "names.csv"
SPLITS_JSON = DATA / "splits.json"
WATCHLIST = DATA / "watchlist.txt"
BACKFILL_JSON = DATA / "backfill.json"

DEFAULT_STOCK = "00631L"

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"
)

FIELDS = ["code", "tp", "ts", "adj"] + [f"p{i}" for i in range(1, 16)] + [f"s{i}" for i in range(1, 16)]


def session() -> requests.Session:
    s = requests.Session()
    s.headers["User-Agent"] = UA
    s.headers["Accept-Language"] = "zh-TW,zh;q=0.9"
    return s


def get(sess: requests.Session, url: str, *, tries: int = 3, **kw) -> requests.Response:
    """GET／POST 失敗時退避重試；最後一次的例外照樣丟出去。"""
    method = kw.pop("method", "GET")
    kw.setdefault("timeout", 60)
    for i in range(tries):
        try:
            r = sess.request(method, url, **kw)
            r.raise_for_status()
            return r
        except requests.RequestException:
            if i == tries - 1:
                raise
            time.sleep(5 * (i + 1))
    raise AssertionError("unreachable")


def to_int(s: str) -> int:
    s = s.replace(",", "").strip()
    return int(s) if s not in ("", "-") else 0


def to_float(s: str) -> float | None:
    s = s.replace(",", "").strip()
    try:
        return float(s)
    except ValueError:
        return None  # '--'、'---'、'除權息' 之類


def iso(d: str) -> str:
    """20261127 → 2026-11-27"""
    d = d.strip().replace("/", "").replace("-", "")
    return f"{d[:4]}-{d[4:6]}-{d[6:8]}"


# ---- 集保：一週一個 dict，code → levels（1～15 級、16 差異數調整、17 合計）----

Levels = dict[int, tuple[int, int]]  # level → (人數, 股數)


def check_week(levels: Levels) -> str | None:
    """回傳問題描述；沒問題回 None。"""
    total = levels.get(17)
    if not total or total[0] <= 0:
        return "沒有合計列或人數為 0"
    missing = [lv for lv in range(1, 16) if lv not in levels]
    if missing:
        return f"缺少級距 {missing}"
    people = sum(levels[lv][0] for lv in range(1, 16))
    if people != total[0]:
        return f"各級人數加總 {people:,} ≠ 合計 {total[0]:,}"
    shares = sum(levels[lv][1] for lv in range(1, 16))
    adj = levels.get(16, (0, 0))[1]
    if shares + adj == total[1]:
        return None
    if shares - adj == total[1]:
        # 開放資料的「差異數調整」不帶負號（查詢頁會寫 -23,000，開放資料寫 23,000），這裡補回來
        levels[16] = (levels[16][0], -adj)
        return None
    return f"各級股數加總 {shares + adj:,} ≠ 合計 {total[1]:,}"


def tdcc_dates() -> list[str]:
    return sorted(p.stem for p in TDCC_DIR.glob("*.csv"))


def load_week(d: str) -> dict[str, list[int]]:
    """code → [tp, ts, adj, p1..p15, s1..s15]"""
    path = TDCC_DIR / f"{d}.csv"
    out: dict[str, list[int]] = {}
    if path.exists():
        with path.open(encoding="utf-8", newline="") as f:
            r = csv.reader(f)
            next(r, None)
            for row in r:
                out[row[0]] = [int(x) for x in row[1:]]
    return out


def save_week(d: str, rows: dict[str, list[int]]) -> None:
    TDCC_DIR.mkdir(parents=True, exist_ok=True)
    with (TDCC_DIR / f"{d}.csv").open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(FIELDS)
        for code in sorted(rows):
            w.writerow([code, *rows[code]])


def levels_to_row(lv: Levels) -> list[int]:
    return [lv[17][0], lv[17][1], lv.get(16, (0, 0))[1],
            *[lv[k][0] for k in range(1, 16)], *[lv[k][1] for k in range(1, 16)]]


def merge_rows(d: str, new: dict[str, list[int]]) -> int:
    """把新抓到的列併進 d 那週的檔案；回傳新增或變動的檔數。"""
    if not new:
        return 0
    rows = load_week(d)
    changed = sum(1 for c, v in new.items() if rows.get(c) != v)
    if changed:
        rows.update(new)
        save_week(d, rows)
    return changed


# ---- 價格與名稱 ----


def load_prices(d: str) -> dict[str, dict]:
    path = PRICE_DIR / f"{d}.csv"
    out: dict[str, dict] = {}
    if path.exists():
        with path.open(encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                out[row["code"]] = row
    return out


def load_names() -> dict[str, tuple[str, str]]:
    out: dict[str, tuple[str, str]] = {}
    if NAMES_CSV.exists():
        with NAMES_CSV.open(encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                out[row["code"]] = (row["name"], row["market"])
    return out


def save_names(names: dict[str, tuple[str, str]]) -> None:
    with NAMES_CSV.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["code", "name", "market"])
        for code in sorted(names):
            w.writerow([code, *names[code]])


def load_json(path: Path, default):
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return default


def save_json(path: Path, obj) -> None:
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8")


def load_watchlist() -> list[str]:
    if not WATCHLIST.exists():
        return []
    out = []
    for line in WATCHLIST.read_text(encoding="utf-8").splitlines():
        code = line.split("#", 1)[0].strip().upper()
        if code:
            out.append(code)
    return out
