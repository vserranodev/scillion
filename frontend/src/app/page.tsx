import Link from "next/link";
import { unstable_cache } from "next/cache";
import { Navbar } from "@/lib/components";
import { demoSimulate, demoBlueprint, type SimulationExecutionResponse } from "@/lib/api";
import { getApiBaseUrl } from "@/lib/utils";
import { DemoSimCards } from "@/lib/components/demo-cards";

export const dynamic = "force-dynamic";

/* ── Demo config ─────────────────────────────────────── */
const DEMO_CONFIGS = [
  { id: "investment_portfolio_agency",      name: "Investment Portfolio Agency"    },
  { id: "personal_investor_financial_plan", name: "Personal Financial Plan"        },
  { id: "regional_operating_company",       name: "Regional Operating Company"     },
  { id: "psychological_behaviour",          name: "Big Five Personality Dynamics"  },
];

/* ── Feature pillars ─────────────────────────────────── */
const FEATURES = [
  {
    icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><circle cx="17.5" cy="17.5" r="3.5"/></svg>,
    title: "Causal Dynamics Engine",
    desc: "Build causal dynamics models with stocks, flows, and parameters. Wire feedback loops and time delays the way real systems actually work.",
  },
  {
    icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>,
    title: "Monte Carlo",
    desc: "Run thousands of stochastic scenarios in seconds. Quantify uncertainty — see the full distribution of outcomes, not just a single forecast.",
  },
  {
    icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M3 12h3m12 0h3M12 3v3m0 12v3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1M5.6 18.4l2.1-2.1m8.6-8.6 2.1-2.1"/></svg>,
    title: "Influence Graph",
    desc: "Reverse-mode autodiff over every simulation step. Know exactly which parameters drive your outcome — and by how much.",
  },
  {
    icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a2 2 0 0 1 2 2c0 .74-.4 1.39-1 1.73V7h1a7 7 0 0 1 7 7h1a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-1v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-1H2a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1h1a7 7 0 0 1 7-7h1V5.73c-.6-.34-1-.99-1-1.73a2 2 0 0 1 2-2z"/></svg>,
    title: "AI Copilot",
    desc: "Describe your system in plain language. The agent builds the model, tunes parameters, runs sensitivity analysis, and explains what it found.",
  },
];

const fetchDemo = unstable_cache(
  async (blueprintId: string) => {
    try {
      const { data, error } = await demoSimulate({
        baseUrl: getApiBaseUrl(),
        path: { blueprint_id: blueprintId },
        query: { steps: 20, dimensionality: 1 },
      });
      return data && !error ? data : null;
    } catch {
      return null;
    }
  },
  ["demo-simulate"],
  { revalidate: 86400 },
);

const fetchBlueprint = unstable_cache(
  async (blueprintId: string) => {
    try {
      const { data, error } = await demoBlueprint({
        baseUrl: getApiBaseUrl(),
        path: { blueprint_id: blueprintId },
      });
      return data && !error ? data : null;
    } catch {
      return null;
    }
  },
  ["demo-blueprint"],
  { revalidate: 3600 },
);

export default async function HomePage() {
  const [results, structures] = await Promise.all([
    Promise.all(DEMO_CONFIGS.map((c) => fetchDemo(c.id))),
    Promise.all(DEMO_CONFIGS.map((c) => fetchBlueprint(c.id))),
  ]);
  const hasAnyResult = results.some(Boolean);

  return (
    <main className="min-h-screen overflow-x-hidden" style={{ background: "var(--bg-base)" }}>
      <Navbar
        rightSlot={
          <Link href="/auth" className="rounded-full px-5 py-1.5 text-[13px] font-semibold hover:brightness-110 transition-all duration-200"
            style={{ background: "var(--accent)", color: "var(--bg-base)" }}>
            Sign in
          </Link>
        }
      />

      {/* ── Hero ── */}
      <section className="relative overflow-hidden min-h-[calc(100vh-52px)] flex items-center">
        <div className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 h-[600px] w-[800px] opacity-[0.07] blur-[120px]"
          style={{ background: "radial-gradient(circle, var(--accent), transparent 70%)" }} />
        <div className="relative mx-auto w-full max-w-3xl px-6 py-24 text-center">
          <div className="flex items-center justify-between w-full mb-10">
            {(["Model", "Simulate", "Optimize"] as const).map((verb, i) => (
              <span key={verb} className="flex items-center gap-1.5">
                <span className="accent-text font-bold uppercase tracking-[0.12em] text-[11px] sm:text-[13px] md:text-[15px] lg:text-[17px]">{verb}</span>
                {i < 2 && <span className="text-[10px]" style={{ color: "rgba(var(--accent-rgb),0.35)" }}>·</span>}
              </span>
            ))}
          </div>
          <h1 className="whitespace-nowrap font-bold leading-[1.04] tracking-[-0.035em] text-center w-full"
            style={{ fontSize: "clamp(1.6rem, 4vw, 3.25rem)", color: "var(--fg)" }}>
            Decision intelligence engine
          </h1>
          <h2 className="mt-6 mx-auto max-w-[420px] text-[clamp(1.1rem,2.2vw,1.5rem)] font-bold tracking-tight leading-tight text-center"
            style={{ color: "var(--fg)" }}>
            Take the lead on spotting<br />
            <span style={{ color: "var(--accent)" }}>causal & explainable dynamics</span>
          </h2>
          <p className="mx-auto mt-4 max-w-[240px] text-[13px] font-medium leading-relaxed text-center"
            style={{ color: "rgba(var(--fg-rgb),0.55)" }}>
            Build causal dynamics models, run simulations and optimize with AI.
          </p>
          <div className="mt-10 flex items-center justify-center gap-3">
            <Link href="/auth" className="rounded-full px-7 py-2.5 text-[13px] font-semibold hover:brightness-110 transition-all duration-200"
              style={{ background: "var(--accent)", color: "var(--bg-base)" }}>
              Get started
            </Link>
          </div>
        </div>
      </section>


      {/* ── Live simulation results ── */}
      {hasAnyResult && (
        <section className="mx-auto max-w-6xl px-6 py-24">
          <div className="text-center mb-12">
            <p className="text-[10px] font-bold uppercase tracking-widest mb-3" style={{ color: "var(--accent)", opacity: 0.7 }}>Plug-and-play blueprints</p>
            <h2 className="text-[clamp(1.5rem,3vw,2.25rem)] font-bold tracking-tight" style={{ color: "var(--fg)" }}>
              Load a model. Run it instantly.
            </h2>
            <p className="mt-3 text-[14px] max-w-lg mx-auto leading-relaxed" style={{ color: "rgba(var(--fg-rgb),0.6)" }}>
              Pre-built blueprints for finance, operations and growth. Computed live on our engine every time you load this page. Pick one, adjust parameters and simulate in seconds.
            </p>
            
          </div>

            {/* ── Feature pillars ── */}
      <section className="mx-auto max-w-5xl px-6 pb-24">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px"
          style={{ background: "rgba(var(--fg-rgb),0.07)", borderRadius: "16px", overflow: "hidden" }}>
          {FEATURES.map(f => (
            <div key={f.title} className="flex flex-col gap-5 p-6"
              style={{ background: "var(--bg-raised)" }}>
              <div style={{ color: "var(--accent)", opacity: 0.75 }}>{f.icon}</div>
              <div className="flex flex-col gap-2">
                <h3 className="text-[13px] font-semibold tracking-tight" style={{ color: "var(--fg)" }}>{f.title}</h3>
                <p className="text-[11.5px] leading-relaxed" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>{f.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
          <DemoSimCards
            names={DEMO_CONFIGS.map((c) => c.name)}
            results={results.filter(Boolean) as SimulationExecutionResponse[]}
            structures={structures}
          />
        </section>
      )}

      {/* ── Divider ── */}
      <div className="mx-auto max-w-5xl px-6">
        <div style={{ height: "1px", background: "linear-gradient(90deg, transparent, rgba(var(--fg-rgb),0.1) 30%, rgba(var(--fg-rgb),0.1) 70%, transparent)" }} />
      </div>

      {/* ── CTA ── */}
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 opacity-[0.04]"
          style={{ background: "radial-gradient(ellipse 80% 50% at 50% 100%, var(--accent), transparent)" }} />
        <div className="relative mx-auto max-w-3xl px-6 py-28 text-center">
          <p className="text-[10px] font-bold uppercase tracking-widest mb-4" style={{ color: "var(--accent)", opacity: 0.65 }}>Get started</p>
          <h2 className="text-[clamp(1.8rem,4vw,2.75rem)] font-bold tracking-tight leading-tight mb-5" style={{ color: "var(--fg)" }}>
            Model<br />your system.
          </h2>
          <p className="text-[14px] max-w-sm mx-auto mb-10 leading-relaxed" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>
            Sign in, load your blueprint, adjust parameters and simulate in under a minute.
          </p>
          <Link href="/auth" className="inline-flex items-center gap-2 rounded-full px-8 py-3 text-[14px] font-semibold hover:brightness-110 transition-all duration-200"
            style={{ background: "var(--accent)", color: "var(--bg-base)" }}>
            Get started free
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
          </Link>
        </div>
      </section>

      {/* ── Divider ── */}
      <div className="mx-auto max-w-5xl px-6">
        <div style={{ height: "1px", background: "linear-gradient(90deg, transparent, rgba(var(--fg-rgb),0.1) 30%, rgba(var(--fg-rgb),0.1) 70%, transparent)" }} />
      </div>

      {/* ── Footer ── */}
      <footer className="pb-10">
        <div className="mx-auto max-w-5xl px-6">
          <p className="pt-6 text-center text-[12px]" style={{ color: "var(--fg)", opacity: 0.35 }}>
            © {new Date().getFullYear()} Scillion
          </p>
        </div>
      </footer>
    </main>
  );
}
