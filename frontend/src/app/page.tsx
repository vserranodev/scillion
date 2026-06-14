import Link from "next/link";
import { unstable_cache } from "next/cache";
import { Navbar } from "@/lib/components";
import { demoSimulate, demoBlueprint, type SimulationExecutionResponse } from "@/lib/api";
import { getApiBaseUrl } from "@/lib/utils";
import { DemoSimCards } from "@/lib/components/demo-cards";
import {
  Reveal,
  Stagger,
  Parallax,
  HeroScroll,
  ScrollProgress,
} from "@/lib/components/landing-motion";
import { CausalField } from "@/lib/components/causal-field";
import { ScillionMark } from "@/lib/components/scillion-mark";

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
    desc: "Build causal dynamics models with stateful and stateless parameters. Wire feedback loops and time delays the way real systems actually work.",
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
    icon: <ScillionMark variant="crest" size={20} />,
    title: "Prometheus agent",
    desc: "Describe your system in plain language. Prometheus builds the model, runs sensitivity analysis and explains what it found as you tell him to.",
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
    <main className="relative min-h-screen overflow-x-hidden" style={{ background: "var(--bg-base)" }}>
      {/* ── Global causal field — covers the whole page, fixed behind content ── */}
      <div aria-hidden className="fixed inset-0 z-0 pointer-events-none">
        <CausalField className="h-full w-full" />
        {/* legibility veil — keeps text crisp while letting the field show through */}
        <div className="absolute inset-0"
          style={{ background: "radial-gradient(ellipse 95% 75% at 50% 32%, transparent, rgba(var(--bg-base-rgb),0.42) 96%)" }} />
        <div className="absolute inset-x-0 top-0 h-32"
          style={{ background: "linear-gradient(to bottom, var(--bg-base), transparent)" }} />
        <div className="absolute inset-x-0 bottom-0 h-32"
          style={{ background: "linear-gradient(to top, var(--bg-base), transparent)" }} />
      </div>

      <div className="relative z-10">
      <ScrollProgress />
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
        {/* focal orbs add depth over the global causal field */}
        <Parallax speed={0.22} className="pointer-events-none absolute inset-0">
          <div className="absolute top-[-4%] left-1/2 h-[640px] w-[860px] opacity-[0.16] blur-[110px] lp-orb"
            style={{ background: "radial-gradient(circle, var(--accent), transparent 68%)" }} />
        </Parallax>
        <Parallax speed={0.4} className="pointer-events-none absolute inset-0">
          <div className="absolute bottom-[4%] right-[8%] h-[460px] w-[560px] opacity-[0.14] blur-[110px] lp-orb-alt"
            style={{ background: "radial-gradient(circle, var(--info), transparent 68%)" }} />
        </Parallax>

        <HeroScroll className="relative z-10 mx-auto w-full max-w-3xl px-6 py-24 text-center">
          <Stagger className="flex items-center justify-between w-full mb-10" step={120} y={14}>
            {(["Model", "Simulate", "Optimize"] as const).map((verb, i) => (
              <span key={verb} className="flex items-center gap-1.5">
                <span className="accent-text font-bold uppercase tracking-[0.12em] text-[11px] sm:text-[13px] md:text-[15px] lg:text-[17px]">{verb}</span>
                {i < 2 && <span className="text-[10px]" style={{ color: "rgba(var(--accent-rgb),0.35)" }}>·</span>}
              </span>
            ))}
          </Stagger>
          <Reveal delay={120} y={28} blur={10}>
            <h1 className="whitespace-nowrap font-bold leading-[1.04] tracking-[-0.035em] text-center w-full"
              style={{ fontSize: "clamp(1.6rem, 4vw, 3.25rem)", color: "var(--fg)" }}>
              Causal dynamics engine
            </h1>
          </Reveal>
          <Reveal delay={240} y={24}>
            <h2 className="mt-6 mx-auto max-w-[420px] text-[clamp(1.1rem,2.2vw,1.5rem)] font-bold tracking-tight leading-tight text-center"
              style={{ color: "var(--fg)" }}>
              Take the lead on spotting<br />
              <span style={{ color: "var(--accent)" }}>causal &amp; explainable dynamics</span>
            </h2>
          </Reveal>
          <Reveal delay={340} y={20}>
            <p className="mx-auto mt-4 max-w-[240px] text-[13px] font-medium leading-relaxed text-center"
              style={{ color: "rgba(var(--fg-rgb),0.55)" }}>
              Build causal dynamics models, run simulations and optimize with AI.
            </p>
          </Reveal>
          <Reveal delay={440} y={16}>
            <div className="mt-10 flex items-center justify-center gap-3">
              <Link href="/auth" className="group relative rounded-full px-7 py-2.5 text-[13px] font-semibold transition-all duration-300 hover:brightness-110 hover:-translate-y-0.5"
                style={{ background: "var(--accent)", color: "var(--bg-base)", boxShadow: "0 8px 30px -8px rgba(var(--accent-rgb),0.5)" }}>
                Start
              </Link>
            </div>
          </Reveal>
          {/* scroll cue */}
        </HeroScroll>
      </section>


      {/* ── Live simulation results ── */}
      {hasAnyResult && (
        <section className="mx-auto max-w-6xl px-6 py-24">
          <Reveal className="text-center mb-12" y={28}>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest mb-3" style={{ color: "var(--accent)", opacity: 0.7 }}>Plug-and-play blueprints</p>
              <h2 className="text-[clamp(1.5rem,3vw,2.25rem)] font-bold tracking-tight" style={{ color: "var(--fg)" }}>
                Load a model. Run it. Prevent.
              </h2>
              <p className="mt-3 text-[14px] max-w-lg mx-auto leading-relaxed" style={{ color: "rgba(var(--fg-rgb),0.6)" }}>
                Pre-built blueprints for finance, operations, growth... Pick one, adjust parameters and simulate in seconds.
              </p>
            </div>
          </Reveal>

            {/* ── Feature pillars ── */}
      <section className="mx-auto max-w-5xl px-6 pb-24">
        <Stagger className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3"
          step={90} y={22}>
          {FEATURES.map(f => (
            <div key={f.title}
              className="group flex flex-col gap-3 rounded-2xl p-4 sm:p-5 h-full backdrop-blur-sm transition-all duration-300 hover:-translate-y-1 border border-white/[0.06] hover:border-[rgba(var(--accent-rgb),0.28)] hover:shadow-[0_14px_34px_-14px_rgba(0,0,0,0.55)]"
              style={{ background: "rgba(var(--bg-raised-rgb),0.5)" }}>
              <div className="grid place-items-center h-8 w-8 sm:h-9 sm:w-9 rounded-xl transition-all duration-300 group-hover:scale-110 group-hover:-translate-y-0.5 bg-[rgba(var(--accent-rgb),0.1)] border border-[rgba(var(--accent-rgb),0.2)] group-hover:bg-[rgba(var(--accent-rgb),0.18)] group-hover:border-[rgba(var(--accent-rgb),0.4)] group-hover:shadow-[0_0_18px_-2px_rgba(var(--accent-rgb),0.45)]"
                style={{ color: "var(--accent)" }}>
                {f.icon}
              </div>
              <div className="flex flex-col gap-1.5">
                <h3 className="text-[12px] sm:text-[12.5px] font-semibold tracking-tight" style={{ color: "var(--fg)" }}>{f.title}</h3>
                <p className="text-[10.5px] sm:text-[11px] leading-relaxed" style={{ color: "rgba(var(--fg-rgb),0.5)" }}>{f.desc}</p>
              </div>
            </div>
          ))}
        </Stagger>
      </section>
          <Reveal y={32} blur={10}>
            <DemoSimCards
              names={DEMO_CONFIGS.map((c) => c.name)}
              results={results.filter(Boolean) as SimulationExecutionResponse[]}
              structures={structures}
            />
          </Reveal>
        </section>
      )}

      {/* ── Divider ── */}
      <div className="mx-auto max-w-5xl px-6">
        <Reveal>
          <div className="lp-draw-line" style={{ height: "1px", background: "linear-gradient(90deg, transparent, rgba(var(--fg-rgb),0.1) 30%, rgba(var(--fg-rgb),0.1) 70%, transparent)" }} />
        </Reveal>
      </div>

      {/* ── CTA ── */}
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 opacity-[0.04] lp-glow-pulse"
          style={{ background: "radial-gradient(ellipse 80% 50% at 50% 100%, var(--accent), transparent)" }} />
        <div className="relative mx-auto max-w-3xl px-6 py-28 text-center">
          <Reveal y={28} blur={10}>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest mb-4" style={{ color: "var(--accent)", opacity: 0.65 }}>Get started</p>
              <h2 className="text-[clamp(1.8rem,4vw,2.75rem)] font-bold tracking-tight leading-tight mb-5" style={{ color: "var(--fg)" }}>
                Model<br />your system.
              </h2>
              <p className="text-[14px] max-w-sm mx-auto mb-10 leading-relaxed" style={{ color: "rgba(var(--fg-rgb),0.55)" }}>
                Sign in, load your blueprint, adjust parameters and simulate in under a minute.
              </p>
            </div>
          </Reveal>
          <Reveal delay={140} y={18}>
            <Link href="/auth" className="group inline-flex items-center gap-2 rounded-full px-8 py-3 text-[14px] font-semibold transition-all duration-300 hover:brightness-110 hover:-translate-y-0.5"
              style={{ background: "var(--accent)", color: "var(--bg-base)", boxShadow: "0 10px 36px -10px rgba(var(--accent-rgb),0.55)" }}>
              Get started
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="transition-transform duration-300 group-hover:translate-x-1"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
            </Link>
          </Reveal>
        </div>
      </section>

      {/* ── Divider ── */}
      <div className="mx-auto max-w-5xl px-6">
        <Reveal>
          <div className="lp-draw-line" style={{ height: "1px", background: "linear-gradient(90deg, transparent, rgba(var(--fg-rgb),0.1) 30%, rgba(var(--fg-rgb),0.1) 70%, transparent)" }} />
        </Reveal>
      </div>

      {/* ── Footer ── */}
      <footer className="pb-10">
        <div className="mx-auto max-w-5xl px-6">
          <p className="pt-6 text-center text-[12px]" style={{ color: "var(--fg)", opacity: 0.35 }}>
            © {new Date().getFullYear()} Scillion
          </p>
        </div>
      </footer>
      </div>
    </main>
  );
}
