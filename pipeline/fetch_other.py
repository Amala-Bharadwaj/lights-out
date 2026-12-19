import io
import json
import zipfile
from pathlib import Path

import pandas as pd
import requests

RAW = Path(__file__).resolve().parents[1] / "data" / "raw"
EMPOWER = "https://services2.arcgis.com/ZQ4jTQn6k7VPXEwO/arcgis/rest/services/HHS_emPOWER_REST_Service_Public/FeatureServer/2/query"
NCLIM = "https://www.ncei.noaa.gov/data/nclimgrid-daily/access/averages/{y}/{v}-{y}{m:02d}-cty-scaled.csv"
GAZ = "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2023_Gazetteer/2023_Gaz_counties_national.zip"
ATLAS = "https://cdn.jsdelivr.net/npm/us-atlas@3/counties-10m.json"


def empower():
    rows, off = [], 0
    while True:
        r = requests.get(EMPOWER, params={"where": "1=1", "outFields": "FIPS_Code,State,County,Medicare_Benes,Power_Dependent_Devices_DME,O2_Services_Any_DME",
                                          "returnGeometry": "false", "resultOffset": off, "resultRecordCount": 1000, "f": "json"}, timeout=60).json()
        feats = r.get("features", [])
        rows += [f["attributes"] for f in feats]
        if len(feats) < 1000:
            break
        off += 1000
    pd.DataFrame(rows).to_csv(RAW / "empower_county.csv", index=False)
    print("empower", len(rows))


def nclimgrid():
    months = [(y, m) for y in range(2020, 2026) for m in (1, 2, 3, 12)] + [(2026, 1), (2026, 2), (2026, 3)]
    for y, m in months:
        for v in ("prcp", "tmax", "tmin"):
            out = RAW / "nclimgrid" / f"{v}-{y}{m:02d}.csv"
            if out.exists():
                continue
            out.parent.mkdir(exist_ok=True)
            r = requests.get(NCLIM.format(y=y, v=v, m=m), timeout=120)
            if r.ok:
                out.write_bytes(r.content)
            else:
                print("missing", v, y, m)


def gazetteer():
    z = zipfile.ZipFile(io.BytesIO(requests.get(GAZ, timeout=120).content))
    df = pd.read_csv(z.open(z.namelist()[0]), sep="\t", dtype={"GEOID": str})
    df.columns = [c.strip() for c in df.columns]
    df[["GEOID", "USPS", "NAME", "INTPTLAT", "INTPTLONG"]].to_csv(RAW / "county_centroids.csv", index=False)
    (RAW / "counties-10m.json").write_bytes(requests.get(ATLAS, timeout=120).content)


if __name__ == "__main__":
    empower()
    gazetteer()
    nclimgrid()
