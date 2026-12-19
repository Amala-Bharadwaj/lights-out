# Lights Out

Lights Out predicts which United States counties will lose power in an incoming winter storm, and shows how many people in each of those counties depend on electric medical equipment at home. It is meant for the people who have to act before the storm: county emergency managers, home health agencies, oxygen suppliers and family caregivers deciding who to call first and who should leave before the roads close.

Live tool: https://amala-bharadwaj.github.io/lights-out/

How it was tested (slides): https://amala-bharadwaj.github.io/lights-out/deck.html

## Why

Winter Storm Uri left millions of Texas homes without power in February 2021, and the Texas Department of State Health Services counted 246 deaths. The HHS emPOWER program counts more than 3.1 million Medicare patients with a claim for electricity-dependent medical equipment at home, such as oxygen concentrators, ventilators and home dialysis machines. Weather warnings describe the storm. They do not say which counties will actually go dark, and outage maps only show the damage after it has happened.

## What it does

The tool has two views.

Replay a past storm shows a real storm day the model never saw during training. Every county is shaded by the model's chance that at least 5 percent of its homes lose power that day. Red rings mark the counties that really did, from Department of Energy records. The panel compares three ways of picking counties to call: the Lights Out model, simply ranking counties by how often they lost power before, and a storm warning rule (freezing precipitation of 6 mm or more, or gusts of 50 knots or more). For each, it counts how many of its picks really went dark, and how many people on electric medical equipment live in the counties it got right.

Next 7 days reads the current Open-Meteo forecast for every county in a chosen state, runs the model in the browser, and produces a call list for the riskiest day, ranked by the chance of an outage and the number of people on electric equipment. Counties can be checked off as they are called, and the list can be downloaded as a CSV file.

## Results

The model was trained on county days from January 2020 to March 2023 and then frozen. It was scored on 837,892 county days from December 2023 to December 2025.

On the 40 test days when at least 75 counties lost power, 6,529 county outages happened in total. If each method named as many counties as really went dark that day, the Lights Out model named 2,156 of them correctly, ranking by past outages named 1,172, and the storm warning rule named 1,469. The model had the most correct picks on 33 of the 40 days.

Across every test county day, the model's area under the ROC curve is 0.815, against 0.708 for past outages and 0.698 for the warning rule. Its average precision is 0.141 against 0.041 and 0.067, where picking at random would give 0.018.

All numbers come from `docs/data/stats.json`, written by `pipeline/build.py`.

## Data

1. Outages: EAGLE-I recorded electricity outages by county, 15 minute intervals, 2020 to 2025 (Oak Ridge National Laboratory, figshare DOI 10.6084/m9.figshare.24237376). County customer totals come from the 2024 file, with the dataset's modeled customer counts where that is missing.
2. Rain, melted snow and temperature: NOAA nClimGrid-Daily county averages.
3. Wind: daily peak gusts from airport weather stations (ASOS), through the Iowa Environmental Mesonet. Each county uses the highest gust among its three nearest stations.
4. People on electric medical equipment: HHS emPOWER public REST service, county totals.
5. Forecast in the live view: Open-Meteo forecast API.
6. County shapes: us-atlas, from the Census Bureau cartographic boundaries.

## How it works

`pipeline/fetch_outages.py`, `pipeline/fetch_other.py` and `pipeline/fetch_wind.py` download the data. `pipeline/build.py` joins it into one row per county per winter day (December to March), labels a day as an outage when the county's peak number of customers out reaches 5 percent of its customers, and trains a gradient boosted tree classifier (scikit-learn, 250 trees of depth 3) on rain, temperature, wind gusts for that day and the day before, rain the next day, location, county size and the county's past outage rate from the training years only. The trees are exported to `docs/data/model.json` and evaluated in plain JavaScript in `docs/model.js`, so the live view needs no server and no key.

To rebuild:

```
pip install pandas pyarrow scikit-learn requests
cd pipeline
python fetch_outages.py 2020 2021 2022 2023 2024 2025
python fetch_other.py
python fetch_wind.py
python build.py
```

The site is static. Serve `docs/` with any web server.

## Limits

The test gives the model the weather that really happened, so it measures how well the model reads a storm, assuming a perfect forecast. Live accuracy will be lower, because forecasts are wrong too. The live view uses forecast gusts from a weather model, which are measured differently from the airport gusts the model learned from. A county is a large area: it can cross the 5 percent line while most of it keeps power. emPOWER counts only Medicare patients with an equipment claim, so children and younger adults on home equipment are not included.
