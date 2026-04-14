# Business Operations Model
### Robotics Inspection Company — System Dynamics Reference

---

## What This Model Represents

A Zurich-based robotics inspection company operating EASA-certified drone fleets for industrial infrastructure clients (energy, transport, bridges, industrial sites). The company has three revenue streams: annual inspection contracts (€170k ACV), a SaaS platform per user account (€800/month), and event-driven ad-hoc missions.

The model captures how **five organizational departments interact, constrain, and amplify each other** over a 12–36 month horizon. It is designed to surface non-obvious dynamics that arise from delays, feedback loops, and cross-departmental dependencies — the kind of dynamics that are invisible in a spreadsheet but show up as surprises in real operations.

---

## The Five Departments

### PRODUCTION
**Stocks:** `drone_fleet`, `drones_in_delivery`, `certified_pilots`, `pilots_in_onboarding`

The operational core. Revenue capacity is determined by certified pilots × drone fleet — but both scale slowly due to structural delays. Drones take 2 months from order to deployment. Pilots take 2.5 months from hire to certification. These delays compound: when the fleet grows faster than pilots can be certified, the staffing ratio drops below 1.0, SLAs are missed, and NPS falls.

**Key insight:** At t=0 the company is already understaffed (22 pilots vs. 24.2 target for 44 drones, staffing ratio = 0.91). Net pilot growth is barely positive (+0.07/month) because attrition nearly offsets graduation. This bottleneck persists for the first 12+ months of any high-growth realization.

---

### DEVELOPMENT
**Stocks:** `ai_model_quality`, `perceived_ai_quality`, `platform_users`

The AI model quality improves through inspection data volume and R&D spend, but clients experience it with a **5-month lag** (`perceived_ai_quality` chases `ai_model_quality` via exponential smoothing). At t=0, actual quality is 58 but clients perceive 52 — meaning 6 points of unrealised NPS potential that will manifest over the next several months regardless of further investment.

**Key insight:** The gap between `ai_model_quality` and `perceived_ai_quality` is where the most non-obvious ROI lives. R&D investment made today will not show in NPS until month +5. Cutting R&D has an equally delayed negative effect — the model will look fine for 5 months before deteriorating.

The platform flywheel: better AI → more compelling product → faster viral adoption → more inspection data → better AI. `effective_platform_viral_rate` is amplified by AI quality, meaning high-AI scenarios compound platform ARR faster than high-sales scenarios.

---

### GROWTH
**Stocks:** `contracted_clients`, `sales_pipeline`, `brand_equity`, `clients_at_risk`

Two independent inflow loops feed the sales pipeline: paid marketing (amplified by brand equity) and client referrals (gated by NPS). Brand equity multiplies lead efficiency — at brand=62 the company gets 37% more leads per euro of marketing than a brand=0 baseline.

`clients_at_risk` is a **delay buffer** between dissatisfaction and churn. Clients entering this pool are not yet lost — they sit in a 2.5-month remediation window. Recovery probability scales directly with NPS: if AI quality and operations improve simultaneously, the CS team can rescue them. Only unrescued clients flow out as permanent churn.

**Key insight:** The NPS→churn relationship is NOT instantaneous. A company can see NPS declining for months before it shows up in contract churn. This delay creates false confidence — and is precisely where management decisions are most frequently miscalibrated.

---

### FINANCE
**Stocks:** `cash`

Three revenue streams (contracts, SaaS, ad-hoc) minus all departmental costs minus capex reinvestment. The model makes cash runway (`cash_runway_months`) an explicit dynamic variable, not a static runway calculation. As runway compresses, `capex_constraint` (an S-shaped throttle) reduces fleet investment — which slows fleet growth, which slows revenue growth, which sustains the cash pressure. This is the **financial constraint cycle**.

**Key insight:** The ad-hoc revenue stream (40% Monte Carlo deviation) is the dominant source of short-term cash variance. In the worst realizations, €38k/month less in ad-hoc revenue compounds across 12 months into a €456k shortfall — enough to change hiring and capex decisions.

---

### HR / CUSTOMER SUCCESS / OPERATIONS DEPT
**Stocks:** `employee_satisfaction`, `support_backlog`

Three cross-cutting functions that act as connective tissue between departments:

- **HR** (`employee_satisfaction`): Affected by brand prestige and staffing adequacy. Feeds back to Production via `effective_attrition_rate` (unhappy pilots leave faster) and to Development via the AI learning multiplier (disengaged engineers ship slower). At satisfaction=74, there is a 7.5% AI velocity penalty and a 35% higher attrition rate vs. a satisfied team.

- **Customer Success** (`support_backlog`): Ticket volume scales with the client base. Without CS headcount growth, the backlog grows as clients scale, suppressing NPS improvement via `backlog_nps_drag`. CS is not a cost centre — it is a direct lever on retention ROI.

- **Operations Dept** (`operations_efficiency_index`): A composite metric combining staffing ratio, CS backlog health, and employee engagement. Monitored as the cross-org performance signal and feeds into brand building. A company can spend the same marketing budget and get different brand growth depending on how well-run its operations are.

---

## Key Feedback Loops

### 1. The Growth Flywheel (Reinforcing)
More contracts → more inspection data → better AI → better perceived quality (lagged 5 months) → higher NPS → more referrals → more leads → more contracts.

*This loop has a 5-month delay embedded in it. Growth initiatives that improve AI quality will not compound through to referrals until well into the simulation.*

### 2. The Pilot Bottleneck (Balancing)
Fleet grows → staffing gap widens → SLAs missed → NPS falls → churn rises → growth slows → cash pressure → capex constraint tightens → fleet growth slows → gap partially closes.

*This loop self-limits growth in the short term. It can create apparent plateau behavior that looks like a market problem but is actually a hiring pipeline problem.*

### 3. The Financial Constraint Cycle (Balancing)
Revenue growth → more spending → lower runway → capex_constraint tightens → fleet investment drops → revenue growth slows → pressure on cash persists.

*The S-shaped capex throttle means this is a smooth deceleration, not a cliff. But in low-cash-runway realizations (short starting cash), the constraint can become binding within 6 months.*

### 4. The NPS–Churn Delay Chain (Balancing, with delay)
NPS improvement requires: perceived AI quality (5-month lag from actual), adequate staffing (2.5-month hiring lag), and low CS backlog. Even when all three are improving, NPS recovery is gradual due to saturation dynamics `(100 - nps) × rate`. A company that has let NPS fall to 50 faces a structural recovery challenge even with perfect subsequent execution.

### 5. The HR–Production–AI Triangle (Reinforcing)
Better employee satisfaction → lower attrition → more stable pilot team → better staffing ratio → less overwork pressure → higher satisfaction. AND: better satisfaction → faster AI development → better product → stronger brand → higher recruiter appeal → better satisfaction.

---

## Delay Chains

| Delay | Stock | Duration | What it means |
|-------|-------|----------|---------------|
| Drone delivery | `drones_in_delivery` | 2 months | Capex decisions today don't improve operational capacity for 2 months |
| Pilot onboarding | `pilots_in_onboarding` | 2.5 months | Hiring decisions today don't relieve staffing pressure for 2.5 months |
| AI perception | `perceived_ai_quality` | ~5 months | R&D investment today won't show in NPS until month +5 |
| Client remediation | `clients_at_risk` | 2.5 months | NPS decline today won't show as confirmed churn for 2.5 months |

These four delays mean that the model's behavior 3–6 months into the future is largely already determined by current stocks. Early intervention matters disproportionately.

---

## Monte Carlo Interpretation

The model runs 15 simultaneous realizations. The high-variance parameters are:

| Parameter | Deviation | Why |
|-----------|-----------|-----|
| `sales_pipeline` | 22% | Funnel is lumpy — one large energy client changes everything |
| `sales_conversion_rate` | 25% | Enterprise deals are binary |
| `monthly_churn_rate` | 35% | Rare, discrete, non-continuous events |
| `referral_rate` | 30% | Social and unpredictable |
| `platform_viral_rate` | 35% | Product-led growth is non-linear |
| `adhoc_baseline` | 40% | Purely event-driven |
| `clients_at_risk` | 25% | Starting remediation pipeline is uncertain |

The Monte Carlo spread answers: **how different can outcomes be given the same strategy, different starting luck?** High-deviation realizations show whether the model is robust or fragile to its most uncertain variables.

---

## Time Step

**1 step = 1 month. Default simulation = 12 steps = 12 months.**

`dt = 1.0` — all flow rates and parameters are expressed in monthly units. Running 24 or 36 steps extends the horizon to 2 or 3 years, which is where the AI flywheel and pilot bottleneck resolution become clearly visible.

---

## Initial State (t=0)

| Metric | Value |
|--------|-------|
| Monthly revenue | €1,243k |
| ARR run-rate | €14.9M |
| Cash | €9.2M |
| Cash runway | ~18 months |
| Staffing ratio | 0.91 (understaffed) |
| NPS | 72 (net: +0.07/month) |
| AI quality | 58 (perceived: 52) |
| Operations efficiency | 0.643 |
| Net cash flow | ~+€523k/month |

---

## Parameters to Experiment With

- **`capex_rate`** — Raise it to grow the fleet faster; watch how it interacts with cash runway and the financial constraint cycle.
- **`rd_monthly`** — The AI flywheel lever. Returns are delayed 5 months but compound through viral platform growth.
- **`hiring_speed`** — Increasing it from 0.18 relieves the pilot bottleneck faster; limited by pipeline, not budget.
- **`sales_conversion_rate`** — The single highest-impact growth parameter. Monte Carlo variance here dominates the distribution of outcomes.
- **`ai_perception_lag`** — Reducing it (faster feedback loops with clients, more frequent check-ins) accelerates NPS return on R&D investment.
- **`platform_viral_rate`** — Product-led growth lever. High variance means this is where strategic upside lives in good realizations.
