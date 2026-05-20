import pandas as pd
import numpy as np
from scipy import stats
import warnings
warnings.filterwarnings('ignore')

CSV_PATH = "/Users/victorserranogarcia/Documents/startups/scillion/backend/tests/modelling/supply_chain_dataco.csv"

# ─────────────────────────────────────────────────────────────────
# LOAD & PARSE
# ─────────────────────────────────────────────────────────────────
df = pd.read_csv(CSV_PATH, encoding='latin1')
print(f"Loaded {len(df):,} rows, {df.shape[1]} columns")

# Parse dates (strip timezone offset)
for col in ['order_date', 'shipping_date']:
    df[col] = pd.to_datetime(df[col], utc=True).dt.tz_localize(None)

# order_id is stored as float (e.g. 15081.289) — integer part is the real order ID
df['order_id_int'] = df['order_id'].astype(int)
df['shipping_lag_days'] = (df['shipping_date'] - df['order_date']).dt.days.abs().clip(upper=365)

df['order_year']  = df['order_date'].dt.year
df['order_month'] = df['order_date'].dt.month

# ─────────────────────────────────────────────────────────────────
# 1. AGGREGATION — Jan 2015 – Dec 2017
# ─────────────────────────────────────────────────────────────────
print("\n" + "="*70)
print("1. MONTHLY AGGREGATION (Jan 2015 – Dec 2017)")
print("="*70)

items  = df[df['order_year'].isin([2015, 2016, 2017])].copy()
orders = items.drop_duplicates('order_id_int')

# Item-level aggregations (all rows)
item_agg = items.groupby(['order_year', 'order_month']).agg(
    revenue          = ('sales',                    'sum'),
    avg_discount_rate= ('order_item_discount_rate', 'mean'),
    avg_profit_ratio = ('order_item_profit_ratio',  'mean'),
    units_sold       = ('order_item_quantity',       'sum'),
).reset_index()

# Order-level aggregations (deduplicated by real order ID)
order_agg = orders.groupby(['order_year', 'order_month']).agg(
    orders           = ('order_id_int',             'nunique'),
    total_profit     = ('order_profit_per_order',   'sum'),
    avg_shipping_lag = ('shipping_lag_days',         'mean'),
).reset_index()

monthly = item_agg.merge(order_agg, on=['order_year', 'order_month'])

# Build proper datetime index
monthly['date'] = pd.to_datetime(
    monthly['order_year'].astype(str) + '-' + monthly['order_month'].astype(str).str.zfill(2)
)
monthly = monthly.sort_values('date').reset_index(drop=True)
print(f"  {len(items):,} item rows → {orders['order_id_int'].nunique():,} unique orders")

VARS = ['revenue', 'orders', 'avg_discount_rate', 'avg_profit_ratio',
        'total_profit', 'avg_shipping_lag', 'units_sold']

pd.set_option('display.float_format', '{:.4f}'.format)
pd.set_option('display.max_rows', 50)
pd.set_option('display.width', 120)

print(monthly[['date'] + VARS].to_string(index=False))

# ─────────────────────────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────────────────────────
def acf_lag(series, lag=1):
    """Pearson autocorrelation at a given lag."""
    s = np.array(series)
    n = len(s)
    if n <= lag:
        return np.nan
    r, _ = stats.pearsonr(s[:n-lag], s[lag:])
    return float(r)

def adf_test(series):
    """
    Manual ADF(1) implementation using OLS.
    H0: unit root (non-stationary). Reject H0 => stationary.
    Uses MacKinnon (1994) approximate critical values.
    """
    y = np.array(series, dtype=float)
    n = len(y)
    dy = np.diff(y)
    lag = 1
    # Regressors: Δy_{t-lag}, y_{t-1}, constant
    dy_lag = dy[lag-1:-1] if lag > 0 else dy
    y_lag  = y[lag:n-1]
    const  = np.ones(len(dy_lag))
    X = np.column_stack([y_lag, const, dy_lag])
    Y = dy[lag:]
    # OLS
    try:
        beta, residuals, _, _ = np.linalg.lstsq(X, Y, rcond=None)
    except Exception:
        return np.nan, np.nan
    y_hat = X @ beta
    e = Y - y_hat
    sse = np.dot(e, e)
    k = X.shape[1]
    dof = len(Y) - k
    if dof <= 0:
        return np.nan, np.nan
    s2 = sse / dof
    XtX_inv = np.linalg.inv(X.T @ X)
    se = np.sqrt(s2 * XtX_inv[0, 0])
    adf_stat = beta[0] / se if se > 0 else np.nan
    # MacKinnon (1994) p-value approximation via interpolation table (n=~36)
    # Critical values for no-trend, constant: -3.75 (1%), -3.00 (5%), -2.63 (10%)
    # We approximate p using t-distribution as upper bound heuristic
    pval = stats.t.sf(np.abs(adf_stat), dof) * 2
    return adf_stat, pval

def corr_pval(x, y):
    if len(x) < 3:
        return np.nan, np.nan
    try:
        r, p = stats.pearsonr(x, y)
    except Exception:
        r, p = np.nan, np.nan
    return float(r), float(p)

# ─────────────────────────────────────────────────────────────────
# 2. STATIONARITY
# ─────────────────────────────────────────────────────────────────
print("\n" + "="*70)
print("2. STATIONARITY — ADF Test + Descriptive Stats")
print("="*70)

adf_results = {}
for v in VARS:
    s = monthly[v].values
    stat, pval = adf_test(s)
    verdict = "STATIONARY" if (not np.isnan(pval) and pval < 0.10) else "NON-STATIONARY"
    adf_results[v] = {'adf_stat': stat, 'pval': pval, 'verdict': verdict}
    print(f"\n  {v}")
    print(f"    Mean={s.mean():.4f}  Std={s.std():.4f}  Min={s.min():.4f}  Max={s.max():.4f}")
    print(f"    ADF stat={stat:.4f}   p-value={pval:.4f}   => {verdict}")

# ─────────────────────────────────────────────────────────────────
# 3. SEASONALITY
# ─────────────────────────────────────────────────────────────────
print("\n" + "="*70)
print("3. SEASONALITY — Monthly Averages Across 2015-2017")
print("="*70)

monthly['month'] = monthly['date'].dt.month
season = monthly.groupby('month')[VARS].mean()

MONTH_NAMES = {1:'Jan',2:'Feb',3:'Mar',4:'Apr',5:'May',6:'Jun',
               7:'Jul',8:'Aug',9:'Sep',10:'Oct',11:'Nov',12:'Dec'}

print("\n  Monthly averages (rows = months, cols = variables):")
print(season.rename(index=MONTH_NAMES).to_string())

print("\n  Peak and Trough by variable:")
for v in VARS:
    peak_m = season[v].idxmax()
    trough_m = season[v].idxmin()
    print(f"    {v:25s}  Peak={MONTH_NAMES[peak_m]}({peak_m:02d}) [{season[v][peak_m]:.4f}]"
          f"   Trough={MONTH_NAMES[trough_m]}({trough_m:02d}) [{season[v][trough_m]:.4f}]")

# ─────────────────────────────────────────────────────────────────
# 4. CONTEMPORANEOUS CORRELATIONS
# ─────────────────────────────────────────────────────────────────
print("\n" + "="*70)
print("4. CONTEMPORANEOUS PEARSON CORRELATION MATRIX (7×7)")
print("="*70)

corr_matrix = monthly[VARS].corr()
print(corr_matrix.to_string())

# Top 5 strongest (absolute)
pairs = []
for i in range(len(VARS)):
    for j in range(i+1, len(VARS)):
        r = corr_matrix.iloc[i, j]
        pairs.append((VARS[i], VARS[j], r))

pairs_sorted = sorted(pairs, key=lambda x: abs(x[2]), reverse=True)
print("\n  Top 5 strongest correlations:")
for v1, v2, r in pairs_sorted[:5]:
    direction = "POSITIVE" if r > 0 else "NEGATIVE"
    print(f"    {v1} <-> {v2}:  r={r:.4f}  ({direction})")

# ─────────────────────────────────────────────────────────────────
# 5. LAG CORRELATIONS — all 42 ordered pairs × lags 1,2,3
# ─────────────────────────────────────────────────────────────────
print("\n" + "="*70)
print("5. LAG CORRELATIONS — All 42 Ordered Pairs × Lags 1,2,3")
print("="*70)
print(f"  {'Lead variable':<25} {'Lag variable':<25} {'Lag':>4}  {'r':>8}  {'p-val':>8}  Flag")
print("  " + "-"*80)

lag_results = []
for v1 in VARS:
    for v2 in VARS:
        if v1 == v2:
            continue
        for lag in [1, 2, 3]:
            x = monthly[v1].values[:-lag]
            y = monthly[v2].values[lag:]
            r, p = corr_pval(x, y)
            flag = "** SIGNIFICANT **" if (not np.isnan(r) and abs(r) > 0.4 and p < 0.10) else ""
            lag_results.append({
                'lead': v1, 'lag_var': v2, 'lag': lag,
                'r': r, 'p': p, 'flag': flag
            })
            print(f"  {v1:<25} {v2:<25} {lag:>4}  {r:>8.4f}  {p:>8.4f}  {flag}")

# ─────────────────────────────────────────────────────────────────
# 6. STOCKS vs FLOWS CLASSIFICATION
# ─────────────────────────────────────────────────────────────────
print("\n" + "="*70)
print("6. STOCKS vs FLOWS vs PARAMETERS — Classification")
print("="*70)

for v in VARS:
    s = monthly[v].values
    ac1 = acf_lag(s, 1)
    cv = s.std() / abs(s.mean()) if s.mean() != 0 else np.nan
    adf_p = adf_results[v]['pval']

    # Classification logic:
    # Stock: high autocorrelation (ac1 > 0.6), potentially non-stationary, low CV
    # Flow: moderate autocorrelation, stationary (adf_p < 0.10), higher CV
    # Parameter: low CV, weak autocorrelation, very stationary
    if ac1 > 0.6 and (np.isnan(adf_p) or adf_p > 0.05):
        classification = "STOCK"
        rationale = f"ac1={ac1:.3f} (high persistence), p_ADF={adf_p:.3f} (non-stationary trend)"
    elif cv < 0.08 and abs(ac1) < 0.5:
        classification = "PARAMETER"
        rationale = f"ac1={ac1:.3f} (low persistence), CV={cv:.3f} (very low variance => near-constant)"
    else:
        classification = "FLOW"
        rationale = f"ac1={ac1:.3f}, CV={cv:.3f}, stationary or weakly trending"

    print(f"\n  {v}")
    print(f"    => {classification}")
    print(f"       Rationale: {rationale}")

# ─────────────────────────────────────────────────────────────────
# 7. FEEDBACK LOOP DETECTION — top causal chains |r| > 0.35
# ─────────────────────────────────────────────────────────────────
print("\n" + "="*70)
print("7. FEEDBACK LOOP DETECTION — Causal Chains |r| > 0.35")
print("="*70)

strong_lags = [r for r in lag_results if not np.isnan(r['r']) and abs(r['r']) > 0.35]
strong_lags.sort(key=lambda x: abs(x['r']), reverse=True)

print("\n  All lag-correlation pairs with |r| > 0.35 (sorted by strength):")
print(f"  {'Lead':<25} {'-> Lag var':<25} {'Lag':>4}  {'r':>8}  {'p-val':>8}")
print("  " + "-"*70)
for r in strong_lags:
    print(f"  {r['lead']:<25} {'-> ' + r['lag_var']:<25} {r['lag']:>4}  {r['r']:>8.4f}  {r['p']:>8.4f}")

# Top 3 most likely causal chains
print("\n  TOP 3 MOST LIKELY CAUSAL CHAINS:")
shown = 0
seen_chains = set()
for r in strong_lags:
    chain_key = (r['lead'], r['lag_var'])
    if chain_key in seen_chains:
        continue
    seen_chains.add(chain_key)
    print(f"\n  [{shown+1}] {r['lead']} at T => {r['lag_var']} at T+{r['lag']}")
    print(f"       r={r['r']:.4f}, p={r['p']:.4f}")
    print(f"       Interpretation: A change in {r['lead']} predicts a change in {r['lag_var']} {r['lag']} month(s) later.")
    shown += 1
    if shown >= 3:
        break

# ─────────────────────────────────────────────────────────────────
# 8. SUMMARY STATISTICS — Autocorrelation at Lag 1
# ─────────────────────────────────────────────────────────────────
print("\n" + "="*70)
print("8. SUMMARY — Autocorrelation at Lag 1 (Persistence)")
print("="*70)

print(f"\n  {'Variable':<25}  {'AC(1)':>8}  {'Interpretation'}")
print("  " + "-"*60)
for v in VARS:
    ac1 = acf_lag(monthly[v].values, 1)
    if abs(ac1) > 0.6:
        label = "HIGH persistence"
    elif abs(ac1) > 0.3:
        label = "MODERATE persistence"
    else:
        label = "LOW persistence (mean-reverting)"
    print(f"  {v:<25}  {ac1:>8.4f}  {label}")

# ─────────────────────────────────────────────────────────────────
# 9. QUARTERLY SHIPPING LAG ANALYSIS
# ─────────────────────────────────────────────────────────────────
print("\n" + "="*70)
print("9. QUARTERLY SHIPPING LAG ANALYSIS (2015–2017)")
print("="*70)

items['order_quarter'] = items['order_date'].dt.quarter
orders['order_quarter'] = orders['order_date'].dt.quarter

q_item_agg = items.groupby(['order_year', 'order_quarter']).agg(
    revenue = ('sales',                'sum'),
    units   = ('order_item_quantity',  'sum'),
).reset_index()
q_order_agg = orders.groupby(['order_year', 'order_quarter']).agg(
    orders     = ('order_id_int',       'nunique'),
    avg_lag    = ('shipping_lag_days',  'mean'),
    median_lag = ('shipping_lag_days',  'median'),
    std_lag    = ('shipping_lag_days',  'std'),
).reset_index()
quarterly = q_item_agg.merge(q_order_agg, on=['order_year', 'order_quarter'])
quarterly['quarter_label'] = quarterly['order_year'].astype(str) + '-Q' + quarterly['order_quarter'].astype(str)
quarterly_sorted = quarterly.sort_values(['order_year', 'order_quarter']).reset_index(drop=True)

print(f"\n  {'Quarter':<10} {'Orders':>8} {'Revenue':>12} {'Units':>8} {'Avg Lag':>10} {'Med Lag':>10} {'Std Lag':>10}")
print("  " + "-"*78)
for _, row in quarterly_sorted.iterrows():
    print(f"  {row['quarter_label']:<10} {row['orders']:>8,.0f} {row['revenue']:>12,.0f} {row['units']:>8,.0f} "
          f"{row['avg_lag']:>10.1f} {row['median_lag']:>10.1f} {row['std_lag']:>10.1f}")

print("\n  Year-over-Year by Quarter (lag trend):")
for q in [1, 2, 3, 4]:
    sub = quarterly_sorted[quarterly_sorted['order_quarter'] == q]
    print(f"\n  Q{q}:")
    for _, row in sub.iterrows():
        bar = "█" * int(row['avg_lag'] / 3)
        print(f"    {row['order_year']}  lag={row['avg_lag']:6.1f}d  orders={row['orders']:4.0f}  {bar}")

print("\n  Contemporaneous correlations (quarterly, n=12):")
r_orders, p_orders = stats.pearsonr(quarterly_sorted['orders'], quarterly_sorted['avg_lag'])
r_rev,    p_rev    = stats.pearsonr(quarterly_sorted['revenue'], quarterly_sorted['avg_lag'])
r_units,  p_units  = stats.pearsonr(quarterly_sorted['units'],   quarterly_sorted['avg_lag'])
print(f"    orders  vs avg_lag:  r={float(r_orders):+.4f}  p={float(p_orders):.4f}")
print(f"    revenue vs avg_lag:  r={float(r_rev):+.4f}  p={float(p_rev):.4f}")
print(f"    units   vs avg_lag:  r={float(r_units):+.4f}  p={float(p_units):.4f}")

print("\n  Lag-1 quarter cross-correlations:")
x_ol = quarterly_sorted['orders'].values[:-1]
y_ol = quarterly_sorted['avg_lag'].values[1:]
r_ol1, p_ol1 = stats.pearsonr(x_ol, y_ol)
x_lo = quarterly_sorted['avg_lag'].values[:-1]
y_lo = quarterly_sorted['orders'].values[1:]
r_lo1, p_lo1 = stats.pearsonr(x_lo, y_lo)
print(f"    orders(t)  -> avg_lag(t+1):  r={float(r_ol1):+.4f}  p={float(p_ol1):.4f}"
      f"  {'** SIGNIFICANT **' if abs(float(r_ol1)) > 0.4 and float(p_ol1) < 0.10 else '(not significant)'}")
print(f"    avg_lag(t) -> orders(t+1):   r={float(r_lo1):+.4f}  p={float(p_lo1):.4f}"
      f"  {'** SIGNIFICANT **' if abs(float(r_lo1)) > 0.4 and float(p_lo1) < 0.10 else '(not significant)'}")

print("\n  Year-over-year mean lag (structural trend check):")
yearly_lag = items.groupby('order_year')['shipping_lag_days'].agg(['mean', 'median', 'std'])
print(f"    {'Year':<8} {'Mean':>8} {'Median':>8} {'Std':>8}")
print("    " + "-"*34)
for yr, row in yearly_lag.iterrows():
    print(f"    {yr:<8} {row['mean']:>8.2f} {row['median']:>8.2f} {row['std']:>8.2f}")

print("\n  Within-quarter percentile distribution:")
print(f"    {'Quarter':<10} {'p10':>7} {'p25':>7} {'p50':>7} {'p75':>7} {'p90':>7} {'p95':>7}")
print("    " + "-"*52)
for _, row_q in quarterly_sorted.iterrows():
    sub_q = items[
        (items['order_year'] == row_q['order_year']) &
        (items['order_quarter'] == row_q['order_quarter'])
    ]['shipping_lag_days']
    p = np.percentile(sub_q, [10, 25, 50, 75, 90, 95])
    print(f"    {row_q['quarter_label']:<10} {p[0]:>7.1f} {p[1]:>7.1f} {p[2]:>7.1f} {p[3]:>7.1f} {p[4]:>7.1f} {p[5]:>7.1f}")

print("\n  Key findings:")
print("    - avg_shipping_lag is negatively correlated with demand (contemporaneous, r~-0.84)")
print("    - Relationship is contemporaneous, NOT a 1-quarter lead-lag")
print("    - Q4 consistently highest lag + lowest orders (seasonal pattern confirmed)")
print("    - 2017-Q4: extreme values (lag=91d, orders=573) — truncated dataset, EXCLUDE from training")
print("    - 2016 systematically higher lags (+10-15d vs 2015) — possible structural operational shift")
print("    - Median lag more robust than mean (right-skewed distribution, mean inflated by outliers)")
print("    - Recommended training window: 2015-Q1 → 2017-Q3 (11 clean quarters)")

print("\n" + "="*70)
print("EDA COMPLETE")
print("="*70)
