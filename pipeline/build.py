import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.metrics import average_precision_score, roc_auc_score

from features import FEATURES, RAW, add_weather_features, counties, weather, wind

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "data"
THRESH = 0.05
TEST_START = pd.Timestamp("2023-11-01")
STORM_MIN = 75


def load():
    o = pd.concat([pd.read_parquet(f) for f in sorted(RAW.glob("outages_daily_*.parquet"))])
    o = o.groupby(["fips_code", "date"]).customers_out.max().reset_index().rename(columns={"fips_code": "fips"})
    c = counties()
    w = weather().merge(wind(c), on=["fips", "date"], how="left")
    w = add_weather_features(w)
    w = w[w.date.dt.month.isin([12, 1, 2, 3]) & (w.date <= "2025-12-31")]
    df = w.merge(c[["fips", "lat", "lon", "Customers", "log_customers"]], on="fips")
    df = df.merge(o, on=["fips", "date"], how="left")
    df["customers_out"] = df.customers_out.fillna(0)
    df = df[df.fips.isin(o.fips.unique())]
    df["share_out"] = df.customers_out / df.Customers
    df["y"] = (df.share_out >= THRESH).astype(int)
    train = df.date < TEST_START
    hist = df[train].groupby("fips").y.mean()
    df["hist_rate"] = df.fips.map(hist).fillna(df.y[train].mean())
    df[["gust", "gust_prev"]] = df[["gust", "gust_prev"]].fillna(-1)
    return df.dropna(subset=["prcp", "tmax", "tmin", "prcp_prev", "tmax_prev", "tmin_prev", "prcp_next"])


def export_trees(model):
    trees = []
    for est in model.estimators_[:, 0]:
        t = est.tree_
        trees.append({"f": t.feature.tolist(), "t": np.round(t.threshold, 4).tolist(), "l": t.children_left.tolist(),
                      "r": t.children_right.tolist(), "v": np.round(t.value[:, 0, 0], 5).tolist()})
    init = float(model._raw_predict_init(np.zeros((1, len(FEATURES))))[0, 0])
    return {"features": FEATURES, "lr": model.learning_rate, "init": init, "trees": trees}


def main():
    df = load()
    train, test = df[df.date < TEST_START], df[df.date >= TEST_START]
    rng = np.random.default_rng(0)
    keep = (train.y == 1) | (rng.random(len(train)) < 0.15)
    tr = train[keep]
    model = GradientBoostingClassifier(n_estimators=250, max_depth=3, learning_rate=0.08, subsample=0.8, random_state=0)
    model.fit(tr[FEATURES], tr.y, sample_weight=np.where(tr.y == 1, 1.0, 1 / 0.15))
    test = test.assign(p_model=model.predict_proba(test[FEATURES])[:, 1], p_hist=test.hist_rate, p_ice=np.maximum(test.icy_prcp / 6, test.gust / 50) + 0.001 * test.prcp)

    def summary(d):
        return {k: {"auc": round(roc_auc_score(d.y, d[k]), 4), "ap": round(average_precision_score(d.y, d[k]), 4)} for k in ("p_model", "p_hist", "p_ice")}

    stats = {"n_train_rows": int(len(train)), "n_test_rows": int(len(test)), "train_pos": int(train.y.sum()), "test_pos": int(test.y.sum()),
             "test_base_rate": round(test.y.mean(), 5), "threshold": THRESH, "overall": summary(test)}

    days = test.groupby("date").y.sum().sort_values(ascending=False)
    storm_days = days[days >= STORM_MIN].index.sort_values()
    per_day = []
    for d in storm_days:
        t = test[test.date == d]
        k = int(t.y.sum())
        row = {"date": d.strftime("%Y-%m-%d"), "n_out": k, "n_counties": int(len(t))}
        for key in ("p_model", "p_hist", "p_ice"):
            top = t.nlargest(k, key)
            row[key] = int(top.y.sum())
        per_day.append(row)
    pd_df = pd.DataFrame(per_day)
    stats["storm_days"] = len(pd_df)
    stats["storm_hits"] = {k: int(pd_df[k].sum()) for k in ("p_model", "p_hist", "p_ice")}
    stats["storm_total"] = int(pd_df.n_out.sum())
    stats["importance"] = dict(zip(FEATURES, np.round(model.feature_importances_, 4).tolist()))
    print(json.dumps(stats, indent=1))

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "model.json").write_text(json.dumps(export_trees(model)))
    (OUT / "stats.json").write_text(json.dumps({**stats, "per_day": per_day}, indent=1))
    rep = test[test.date.isin(storm_days)][["fips", "date", "p_model", "p_hist", "p_ice", "y", "share_out", "prcp", "tmax", "tmin", "gust"]].copy()
    rep["date"] = rep.date.dt.strftime("%Y-%m-%d")
    rep = rep.round({"p_model": 4, "p_hist": 4, "p_ice": 3, "share_out": 4, "prcp": 1, "tmax": 1, "tmin": 1, "gust": 0})
    replay = {d: g.drop(columns="date").to_dict(orient="list") for d, g in rep.groupby("date")}
    (OUT / "replay.json").write_text(json.dumps(replay, separators=(",", ":")))
    c = counties()
    hist = df.groupby("fips").hist_rate.first()
    emp = pd.read_csv(RAW / "empower_county.csv", dtype={"FIPS_Code": str})
    c = c.merge(emp.rename(columns={"FIPS_Code": "fips"})[["fips", "Power_Dependent_Devices_DME", "O2_Services_Any_DME", "Medicare_Benes"]], on="fips", how="left")
    c["hist_rate"] = c.fips.map(hist)
    c = c.round({"lat": 4, "lon": 4, "log_customers": 4, "hist_rate": 5})
    (OUT / "counties.json").write_text(c.rename(columns={"USPS": "st", "NAME": "name", "Power_Dependent_Devices_DME": "dme", "O2_Services_Any_DME": "o2", "Medicare_Benes": "benes", "Customers": "cust"}).to_json(orient="records"))


if __name__ == "__main__":
    main()
