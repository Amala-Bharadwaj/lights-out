import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pandas as pd
import requests

RAW = Path(__file__).resolve().parents[1] / "data" / "raw" / "asos"
STATES = "AL AZ AR CA CO CT DE FL GA ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split()
DAILY = "https://mesonet.agron.iastate.edu/cgi-bin/request/daily.py"
WINTERS = [(f"{y}-11-28", f"{y + 1}-04-02") for y in range(2020, 2025)] + [("2025-11-28", "2026-01-02")]


def get(url, params=None):
    for attempt in range(4):
        try:
            r = requests.get(url, params=params, timeout=300)
            r.raise_for_status()
            return r
        except requests.RequestException:
            time.sleep(20)
    raise RuntimeError(url)


def fetch_state(st):
    net = f"{st}_ASOS"
    g = get(f"https://mesonet.agron.iastate.edu/geojson/network.py?network={net}").json()
    meta = [{"station": f["id"], "lat": f["geometry"]["coordinates"][1], "lon": f["geometry"]["coordinates"][0]} for f in g["features"]]
    out = RAW / f"{st}.csv"
    if not out.exists():
        ids = [m["station"] for m in meta]
        parts = []
        for sts, ets in WINTERS:
            r = get(DAILY, {"network": net, "stations": ids, "sts": sts, "ets": ets, "var": ["max_wind_gust_kts", "max_wind_speed_kts"], "format": "csv"})
            parts.append(r.text if not parts else r.text.split("\n", 1)[1])
        out.write_text("".join(parts))
        print(st, len(ids), flush=True)
    return meta


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(1) as ex:
        metas = list(ex.map(fetch_state, STATES))
    pd.DataFrame([m for ms in metas for m in ms]).drop_duplicates("station").to_csv(RAW / "stations.csv", index=False)


if __name__ == "__main__":
    main()
