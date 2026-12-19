from pathlib import Path

import numpy as np
import pandas as pd

RAW = Path(__file__).resolve().parents[1] / "data" / "raw"
FEATURES = ["prcp", "tmax", "tmin", "prcp_prev", "tmax_prev", "tmin_prev", "prcp_next",
            "icy_prcp", "cold_drop", "gust", "gust_prev", "lat", "lon", "log_customers", "hist_rate"]


STATE_FIPS = dict(zip("AL AZ AR CA CO CT DE DC FL GA ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(),
                      "01 04 05 06 08 09 10 11 12 13 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 44 45 46 47 48 49 50 51 53 54 55 56".split()))


def weather():
    frames = []
    for v in ("prcp", "tmax", "tmin"):
        for f in sorted((RAW / "nclimgrid").glob(f"{v}-*.csv")):
            df = pd.read_csv(f, header=None, dtype={1: str})
            vals = df.iloc[:, 6:37].apply(pd.to_numeric, errors="coerce")
            vals.columns = range(1, 32)
            fips = df[2].str[:2].map(STATE_FIPS) + df[1].str[2:]
            long = vals.assign(fips=fips, year=df[3], month=df[4]).melt(["fips", "year", "month"], var_name="day", value_name=v)
            long = long[long[v] > -99]
            long["date"] = pd.to_datetime(dict(year=long.year, month=long.month, day=long.day), errors="coerce")
            frames.append(long.dropna(subset=["date"])[["fips", "date", v]].assign(var=v))
    w = pd.concat(frames)
    w = w.pivot_table(index=["fips", "date"], columns="var", values=["prcp", "tmax", "tmin"]).droplevel(1, axis=1)
    return w.reset_index()


def add_weather_features(w):
    w = w.sort_values(["fips", "date"]).copy()
    g = w.groupby("fips")
    w["prcp_prev"] = g.prcp.shift(1)
    w["tmax_prev"] = g.tmax.shift(1)
    w["tmin_prev"] = g.tmin.shift(1)
    w["prcp_next"] = g.prcp.shift(-1)
    w["gust_prev"] = g.gust.shift(1)
    w["icy_prcp"] = np.where(w.tmax <= 2, w.prcp, 0.0)
    w["cold_drop"] = w.tmin_prev - w.tmin
    return w


def counties():
    c = pd.read_csv(RAW / "county_centroids.csv", dtype={"GEOID": str}).rename(columns={"GEOID": "fips", "INTPTLAT": "lat", "INTPTLONG": "lon"})
    m = pd.read_csv(RAW / "MCC.csv", encoding="utf-8-sig")
    m["fips"] = m.County_FIPS.astype(str).str.zfill(5)
    c = c.merge(m[["fips", "Customers"]], on="fips")
    t = pd.read_csv(RAW / "total_customers_2024.csv", dtype={"fips": str}).set_index("fips").total_customers
    c["Customers"] = c.fips.map(t).fillna(c.Customers)
    c["log_customers"] = np.log10(c.Customers.clip(lower=1))
    return c


def wind(c):
    st = pd.read_csv(RAW / "asos" / "stations.csv")
    d = pd.concat([pd.read_csv(f, na_values=["M", "None", ""]) for f in (RAW / "asos").glob("[A-Z][A-Z].csv")])
    d["gust"] = d[["max_wind_gust_kts", "max_wind_speed_kts"]].max(axis=1)
    d = d.dropna(subset=["gust"])
    d = d[d.station.isin(st.station)]
    st = st[st.station.isin(d.station.unique())].reset_index(drop=True)
    lat0, lon0 = np.radians(c.lat.values)[:, None], np.radians(c.lon.values)[:, None]
    lat1, lon1 = np.radians(st.lat.values)[None, :], np.radians(st.lon.values)[None, :]
    dist = np.hypot((lon1 - lon0) * np.cos((lat0 + lat1) / 2), lat1 - lat0)
    near = np.argsort(dist, axis=1)[:, :3]
    pairs = pd.DataFrame({"fips": np.repeat(c.fips.values, 3), "station": st.station.values[near.ravel()]})
    g = pairs.merge(d[["station", "day", "gust"]], on="station").groupby(["fips", "day"]).gust.max().reset_index()
    g["date"] = pd.to_datetime(g.day)
    return g[["fips", "date", "gust"]]
