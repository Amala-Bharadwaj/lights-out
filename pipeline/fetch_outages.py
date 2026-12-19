import subprocess
import sys
from pathlib import Path

import pandas as pd

RAW = Path(__file__).resolve().parents[1] / "data" / "raw"
FILES = {2020: 42547894, 2021: 42547891, 2022: 42547897, 2023: 44574907, 2024: 53581661, 2025: 62164877}


def reduce_year(year, fid):
    out = RAW / f"outages_daily_{year}.parquet"
    if out.exists():
        return
    csv = RAW / f"eaglei_{year}.csv"
    if not csv.exists():
        subprocess.run(["curl", "-s", "-L", "-o", str(csv), f"https://ndownloader.figshare.com/files/{fid}"], check=True)
    parts = []
    col = "sum" if "sum" in open(csv).readline() else "customers_out"
    for chunk in pd.read_csv(csv, usecols=["fips_code", col, "run_start_time"], dtype={"fips_code": str}, chunksize=5_000_000):
        chunk = chunk.rename(columns={col: "customers_out"})
        t = pd.to_datetime(chunk.run_start_time) - pd.Timedelta(hours=6)
        chunk = chunk[t.dt.month.isin([11, 12, 1, 2, 3, 4])]
        t = t[chunk.index]
        parts.append(chunk.assign(date=t.dt.normalize()).groupby(["fips_code", "date"]).customers_out.max())
    s = pd.concat(parts).groupby(level=[0, 1]).max()
    s.reset_index().to_parquet(out)
    csv.unlink()
    print(year, len(s), flush=True)


if __name__ == "__main__":
    for y in map(int, sys.argv[1:]):
        reduce_year(y, FILES[y])
