# Delivery growth take-home: working files

Reproduces every number in the memo and powers the weekly decision tool.

## Contents
- `data/cohorts_raw.csv`: the cohort file as received (832 rows, 26 weeks x 4 markets x 2 channels x 4 tiers).
- `analysis.py`: data checks, mislabel exclusion, tier economics, paired weekly tier tests, ad-spend response, incremental activation economics. Writes `outputs/*.csv`.
- `sizing.py`: weekly impact of the playbook moves, plus model assumption checks (repeat rate and GMV vs spend, fit quality).
- `power.py`: noise levels and minimum detectable effects for the test design.
- `cut_sizing.js`: ad-cut scenario using the tool's own engine (30-day basis and EUR 30 repeat-value basis).
- `outputs/`: `cohorts_clean.csv` (16 Market C 45% rows removed), `tier_economics.csv`, `paired_cp30.csv`, `paired_ltv.csv`, `ad_response.csv`, `act_vs_ads.csv`, `incremental.csv`.
- `tool/core.js`: all calculations of the decision tool (pure JavaScript, no DOM).
- `tool/template.html`: page shell. `tool/dist/` holds the built page plus sample data, as published.
- `tool/test.js`: run the engine from the command line, e.g. `node tool/test.js data/cohorts_raw.csv 12`.
- `tool/stress.csv`: a deliberately broken file (blank value, missing latest week) to show the "No call" behaviour.

## Run
```
pip install pandas numpy --break-system-packages
python3 analysis.py
python3 sizing.py
python3 power.py
node tool/test.js data/cohorts_raw.csv 12
```
To rebuild the page after editing `core.js`:
```
python3 -c "t=open('tool/template.html').read();open('tool/dist/index.html','w').write(t.replace('/*CORE*/',open('tool/core.js').read()))"
```

## Key assumptions (also in the memo)
- Value per signup = (30-day contribution profit + EUR 30 x repeat users) / signups. Contribution profit already nets out discount and ad spend.
- All paid signups are incremental (no measured halo on organic).
- Tier comparisons are paired by week. Tiers look randomised (signups balanced across tiers).
- Ad-spend effects come from week-to-week variation, so they are observational and always "Validate first".
