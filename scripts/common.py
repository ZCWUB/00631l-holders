"""共用設定與小工具。"""
from __future__ import annotations

import csv
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
WEB = ROOT / "web"

STOCK = "00631L"
NAME = "元大台灣50正2"

# 分割／反分割。date 是恢復交易的第一天，ratio 是「新股數 ÷ 舊股數」。
# 00631L 在 2026/3/25～3/30 停止交易辦理 1 拆 22，3/31 恢復交易
# （3/24 收 443.15 → 3/31 收 19.26，集保總股數也剛好放大 22 倍再加上新申購）。
SPLITS = [
    {"date": "2026-03-31", "ratio": 22},
]

TDCC_CSV = DATA / f"tdcc_{STOCK}.csv"
PRICE_CSV = DATA / f"price_{STOCK}.csv"

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"
)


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


def to_float(s: str) -> float:
    s = s.replace(",", "").strip()
    return float(s) if s not in ("", "-", "--") else 0.0


def iso(d: str) -> str:
    """20261127 → 2026-11-27"""
    d = d.strip().replace("/", "").replace("-", "")
    return f"{d[:4]}-{d[4:6]}-{d[6:8]}"


# ---- 集保資料：長格式 CSV，一週 17 列（1～15 級、16 差異數調整、17 合計）----

TdccStore = dict[str, dict[int, tuple[int, int, float]]]


def load_tdcc() -> TdccStore:
    store: TdccStore = {}
    if TDCC_CSV.exists():
        with TDCC_CSV.open(encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                store.setdefault(row["date"], {})[int(row["level"])] = (
                    int(row["people"]),
                    int(row["shares"]),
                    float(row["pct"]),
                )
    return store


def save_tdcc(store: TdccStore) -> None:
    DATA.mkdir(exist_ok=True)
    with TDCC_CSV.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["date", "level", "people", "shares", "pct"])
        for d in sorted(store):
            for lv in sorted(store[d]):
                p, s, pct = store[d][lv]
                w.writerow([d, lv, p, s, f"{pct:.2f}"])


def check_week(levels: dict[int, tuple[int, int, float]]) -> str | None:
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
    shares = sum(levels[lv][1] for lv in range(1, 17) if lv in levels)
    if shares != total[1]:
        return f"各級股數加總 {shares:,} ≠ 合計 {total[1]:,}"
    return None


# ---- 收盤價：date,close（未還原） ----


def load_prices() -> dict[str, float]:
    out: dict[str, float] = {}
    if PRICE_CSV.exists():
        with PRICE_CSV.open(encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                out[row["date"]] = float(row["close"])
    return out


def save_prices(prices: dict[str, float]) -> None:
    DATA.mkdir(exist_ok=True)
    with PRICE_CSV.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["date", "close"])
        for d in sorted(prices):
            w.writerow([d, f"{prices[d]:.2f}"])
