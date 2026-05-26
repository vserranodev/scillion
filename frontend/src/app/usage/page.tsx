"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Navbar, NoticeToast, BlueprintSection } from "@/lib/components";
import { applyBlueprint } from "@/lib/api";
import { getAccessToken } from "@/lib/utils";

export default function UsagePage() {
  const router = useRouter();
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    introduction: true,
    fundamentals: false,
    elements: false,
    workflow: false,
    operations: false,
    calibration: false,
    predictive: false,
    influence_graph: false,
    structure_graph: false,
    vectorization: false,
    examples: false,
    practices: false,
    troubleshooting: false,
    advanced: false,
    data_sources: false,
    assistant: false,
  });
  const [toast, setToast] = useState<string | null>(null);
  const [toastAction, setToastAction] = useState<{ label: string; onClick: () => void } | undefined>(undefined);

  const toggleSection = (section: string) => {
    setExpandedSections(prev => ({ ...prev, [section]: !prev[section] }));
  };

  async function handleLoadTemplate(blueprintId: string) {
    try {
      const res = await applyBlueprint({ path: { blueprint_id: blueprintId } });
      if (res.data) {
        const data = res.data as { state_name?: string; state_id?: number };
        setToast(`"${data.state_name}" created`);
        setToastAction({ label: "Go to template model", onClick: () => router.push(`/dashboard/${data.state_id}`) });
        router.refresh();
      }
    } catch {
      setToast("Failed to load template");
    }
  }

  return (
    <div className="min-h-screen" style={{ background: "var(--bg-base)" }}>
      <Navbar />
      <NoticeToast
        message={toast}
        action={toastAction}
        onClose={() => setToast(null)}
        tone="success"
      />
      {/* Header */}
      <div className="border-b" style={{ borderColor: "var(--border-default)" }}>
        <div className="max-w-4xl mx-auto px-6 py-12">
          <h1 className="text-5xl font-bold mb-4" style={{ color: "var(--fg)" }}>
            User's guide
          </h1>
          <p className="text-sm mb-5" style={{ color: "rgba(var(--fg-rgb),0.6)" }}>
            A comprehensive guide to understanding and modeling complex dynamic systems using Scillion
          </p>
          <Link
            href="/demo"
            className="inline-flex items-center gap-2 rounded-full px-5 py-2 text-[12px] font-semibold hover:brightness-110 transition-all"
            style={{ background: "var(--accent-subtle)", border: "1px solid rgba(var(--accent-rgb),0.25)", color: "var(--accent)" }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
            </svg>
            See demo →
          </Link>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-4xl mx-auto px-6 py-12 space-y-20">

        {/* Introduction */}
        <section>
          <button
            onClick={() => toggleSection('introduction')}
            className="w-full text-left flex items-center justify-between py-3 px-4 rounded-lg hover:bg-white/5 transition-colors"
            style={{ background: expandedSections.introduction ? "rgba(var(--fg-rgb),0.05)" : "transparent" }}
          >
            <h2 className="text-2xl font-bold" style={{ color: "var(--fg)" }}>
              Introduction
            </h2>
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              style={{
                color: "rgba(var(--fg-rgb),0.68)",
                transform: expandedSections.introduction ? "rotate(180deg)" : "rotate(0deg)",
                transition: "transform 0.3s ease"
              }}
            >
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
          {expandedSections.introduction && (
            <div className="space-y-4 text-sm mt-4 px-4" style={{ color: "rgba(var(--fg-rgb),0.75)", lineHeight: "1.7" }}>
            <p>
              Scillion is a causal dynamics engine designed to help you understand and predict how complex systems evolve over time. Whether you're managing a business, forecasting market behavior, or analyzing organizational dynamics, this tool provides a structured approach to capturing causal relationships and simulating their outcomes.
            </p>
            <p>
              The platform addresses a fundamental challenge: real-world systems are interconnected. Changes in one area ripple through others in ways that aren't always obvious. Traditional spreadsheets make it difficult to model these interdependencies. Scillion solves this by providing a visual, equation-based modeling framework where you define how different elements of your system interact, then watch how they evolve through time.
            </p>
            <p>
              At its core, Scillion follows a causal dynamics methodology — a proven approach used by researchers, strategists, and planners to understand complex problems in business, economics, public policy, and environmental science. You'll build models by defining stocks (things that accumulate), flows (what causes change), and parameters (the rules that govern behavior), then run simulations to see what happens.
            </p>

            <p>
              Every relationship in your model is explicit and visible — the rules are defined, equations are readable, and the behaviour of your system is always traceable.
            </p>

            <p>
              The engine is built on differentiable equations. Every relationship in your model is structured mathematically — sensitivity gradients are computed automatically, showing exactly how each assumption propagates through the system. Every model is <strong><i>autodifferentiable</i></strong>: the engine computes which inputs drive a given outcome in a single backward pass.
            </p>

            <p>
              This is particularly useful when you have domain knowledge but limited historical data. You may not have years of transaction records for deep learning to work from, but you understand your business deeply — the sales cycle, the cost structure, the team dynamics. Scillion lets you encode that understanding as an explicit model, then simulate and stress-test different scenarios with confidence, because every assumption remains visible and editable.
            </p>

             <p>
              You can also learn from historical time-series data, using it to estimate parameters or validate model behaviour. This hybrid approach lets you build from your understanding of the system and refine it with data — or start from the data and layer in domain knowledge from there.
            </p>
            </div>
          )}
        </section>

        {/* Fundamental Concepts */}
        <section>
          <button
            onClick={() => toggleSection('fundamentals')}
            className="w-full text-left flex items-center justify-between py-3 px-4 rounded-lg hover:bg-white/5 transition-colors"
            style={{ background: expandedSections.fundamentals ? "rgba(var(--fg-rgb),0.05)" : "transparent" }}
          >
            <h2 className="text-2xl font-bold" style={{ color: "var(--fg)" }}>
              Fundamental concepts
            </h2>
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              style={{
                color: "rgba(var(--fg-rgb),0.68)",
                transform: expandedSections.fundamentals ? "rotate(180deg)" : "rotate(0deg)",
                transition: "transform 0.3s ease"
              }}
            >
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
          {expandedSections.fundamentals && (
            <div className="space-y-6 text-sm mt-4 px-4" style={{ color: "rgba(var(--fg-rgb),0.75)", lineHeight: "1.7" }}>

            <div>
              <h3 className="font-semibold mb-3" style={{ color: "var(--accent)" }}>Stocks</h3>
              <p>
                Stocks are the core elements of your model.They represent quantities that accumulate or drain over time. Think of stocks as tanks or stores: they hold amounts that can increase or decrease over time. A stock has an initial value (where it starts) and changes based on the flows connected to it. Examples include cash in a bank account, number of customers, inventory levels, workforce size or even abstract quantities like team morale or market share. The key characteristic of a stock is that it persists. It doesn't reset each time step; it carries its value forward. This is why stocks form the backbone of any causal dynamics model.
              </p>
            </div>

            <div>
              <h3 className="font-semibold mb-3" style={{ color: "var(--accent)" }}>Flows</h3>
              <p>
                Flows are equations that cause stocks to change over time. Every flow connects to exactly one stock and either adds to it (inflow) or subtracts from it (outflow). Flows are where the dynamics of your system come to life—they define what actually happens each time step. A flow is calculated based on other elements in your model: stocks, parameters or even other flows. For example, "monthly revenue" might be a flow that equals the number of customers multiplied by average revenue per customer. Each time step, this equation is evaluated and the result is added to your cash reserves stock. Flows are the mechanism by which your system changes.
              </p>
            </div>

            <div>
              <h3 className="font-semibold mb-3" style={{ color: "var(--accent)" }}>Parameters</h3>
              <p>
                Parameters are auxiliary operations or constant values that feed into your flows and other equations. They represent the "rules" and assumptions of your model. Unlike stocks, parameters don't accumulate, they're either fixed numbers (constants) or formulas that are recalculated each step, which means that parameters can be constituted of other parameters and/or stocks. Examples include profit margins, growth rates, cost per unit, conversion rates, or quality factors. Parameters make your model more readable and maintainable by breaking complex flows into smaller, understandable pieces. For instance, instead of writing a massive equation in a flow, you might create parameters for "revenue per customer" and "customer acquisition rate," then use those in your flows.
              </p>
            </div>

            <div>
              <h3 className="font-semibold mb-3" style={{ color: "var(--accent)" }}>Equations and operands</h3>
              <p>
                Every flow and formula-based parameter needs an equation that describes how to calculate its value. Equations reference other stocks, parameters, and flows by name. The "operands" of an equation are the specific elements it depends on. For example, the equation `customers * revenue per customer` has two operands: the "customers" stock and the "revenue per customer" parameter. When the equation is evaluated, it substitutes the current values of those operands and calculates the result. Equations are written in plain mathematical notation everyone can understand: multiplication (*), division (/), addition (+), subtraction (-)...etc. are all supported. The platform automatically handles the mathematics, so you focus on defining the relationships.
              </p>
            </div>

            <div>
              <h3 className="font-semibold mb-3" style={{ color: "var(--accent)" }}>Simulation and time steps</h3>
              <p>
                A simulation runs your model forward through time in discrete steps. Each step represents a period of time—typically one month, quarter, or year. During each step, scillion evaluates all flows using the current stock and parameter values, applies those flows to update the stocks, then moves to the next step. The number of steps you run determines how far into the future you forecast. The "time step" parameter (Δt) represents the duration of each step. If your parameters are defined for monthly behavior and you want to simulate 12 steps, you'll forecast one year ahead. Simulations let you see the full trajectory of your system and understand how it evolves under your current assumptions.
              </p>
            </div>

            <div>
              <h3 className="font-semibold mb-3" style={{ color: "var(--accent)" }}>Constraints and boundaries</h3>
              <p>
                Constraints are optional minimum and maximum boundaries you can place on any stock or parameter to keep simulation values within realistic ranges. For example, you might constrain cash reserves to never go below zero, or an oscillator component to stay within [−1.5, 1.5]. Constraints are enforced at every simulation step: if a value would exceed its bounds it gets clipped to the limit, preventing compounding errors like exponential growth that defies physical reality.
              </p>
              <p style={{ marginTop: "0.75rem" }}>
                You can set just a minimum, just a maximum, or both. In the playground's simulation panel, expand the <strong>Constraints</strong> section to adjust bounds before running. Once you're happy with a set of constraints, click <strong>Save to model</strong> — the bounds are stored on the model and will be pre-loaded every time you open the playground, so you never have to re-enter them. Blueprints can also ship with constraints baked in, which are applied automatically when the template is loaded.
              </p>
            </div>
          </div>
          )}
        </section>

        {/* Elements - Mathematical core */}
        <section>
          <button
            onClick={() => toggleSection('elements')}
            className="w-full text-left flex items-center justify-between py-3 px-4 rounded-lg hover:bg-white/5 transition-colors"
            style={{ background: expandedSections.elements ? "rgba(var(--fg-rgb),0.05)" : "transparent" }}
          >
            <h2 className="text-2xl font-bold" style={{ color: "var(--fg)" }}>
              Elements: The mathematical core
            </h2>
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              style={{
                color: "rgba(var(--fg-rgb),0.68)",
                transform: expandedSections.elements ? "rotate(180deg)" : "rotate(0deg)",
                transition: "transform 0.3s ease"
              }}
            >
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
          {expandedSections.elements && (
          <div className="space-y-4 text-sm mt-4 px-4" style={{ color: "rgba(var(--fg-rgb),0.75)", lineHeight: "1.7" }}>
            <p>
              In Scillion, everything you create, whether it's stocks, parameters or flows, is fundamentally an <strong>Element</strong>. This unified perspective is core to how the system operates mathematically. Each element is a computational unit that can be referenced, composed, and operated on within equations. Understanding this will help you think about your model more powerfully.
            </p>
            <p>
              When you write an equation, you're composing elements together. A flow that references a stock and two parameters is combining three elements into a computation. A parameter that depends on another parameter is a composition of elements. This composability is what gives scillion its flexibility and power—you can build arbitrarily complex models by combining simple elements.
            </p>
            <p>
              Behind the scenes, every element is treated as a differentiable variable in a computational graph. This means scillion can automatically compute how changes in one element propagate through your entire model. When you run an optimization or sensitivity analysis, the engine traces these dependencies to understand exactly how each element influences your outcomes. This is why scillion can do advanced analysis that traditional spreadsheets cannot.
            </p>
            <p>
              The practical takeaway: as you build your model, think of it as a system of interconnected elements. Each Stock, Parameter, and Flow is a building block. The more intentional you are about what each element represents and how it relates to others, the clearer and more powerful your model becomes.
            </p>
          </div>
          )}
        </section>

        {/* Step-by-Step Workflow */}
        <section>
          <button
            onClick={() => toggleSection('workflow')}
            className="w-full text-left flex items-center justify-between py-3 px-4 rounded-lg hover:bg-white/5 transition-colors"
            style={{ background: expandedSections.workflow ? "rgba(var(--fg-rgb),0.05)" : "transparent" }}
          >
            <h2 className="text-2xl font-bold" style={{ color: "var(--fg)" }}>
              Building a model
            </h2>
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              style={{
                color: "rgba(var(--fg-rgb),0.68)",
                transform: expandedSections.workflow ? "rotate(180deg)" : "rotate(0deg)",
                transition: "transform 0.3s ease"
              }}
            >
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
          {expandedSections.workflow && (
          <div className="space-y-8 text-sm mt-4 px-4" style={{ color: "rgba(var(--fg-rgb),0.75)", lineHeight: "1.7" }}>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Step 1: Create a state (your model)</h3>
              <p className="mb-3">
                Begin by creating a new state from the dashboard. You can start from a blank canvas or choose from pre-built templates. Templates are valuable learning resources—they show you how real systems are structured and provide a foundation you can modify. When creating a state, give it a descriptive name that clearly indicates what system it models, such as "Business operations" or "Market dynamics." This helps you and others understand what the model represents at a glance.
              </p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Step 2: Define your stocks</h3>
              <p className="mb-3">
                Stocks are what you want to track and understand. Think carefully about what quantities change in your system. For a business model, you might track cash reserves, customer count, inventory, and team size. For a market model, you might track market share, brand awareness, and competitor activity. Each stock needs an initial value—the amount it starts with before the simulation runs. Choose realistic starting values based on your current state or historical data. You can have anywhere from one stock to dozens, depending on your system's complexity. Start simple with 2-3 key stocks, then expand as you understand the model better.
              </p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Step 3: Create parameters</h3>
              <p className="mb-3">
                Parameters capture the rules and assumptions that govern your system's behavior. They can be constants (fixed values) or formulas (calculated each step). Think about the key metrics and assumptions in your system: profit margins, growth rates, conversion rates, cost structures, and capacity constraints. For constant parameters, simply enter a value (e.g., "acquisition cost: 50" or "margin: 0.3"). For formula-based parameters, you'll define an equation that references stocks and other parameters. Parameters should be named descriptively so anyone reading your model understands what they represent and why they matter.
              </p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Step 4: Map flows (the dynamics)</h3>
              <p className="mb-3">
                Flows are where your model comes alive—they define what actually happens each step. A flow is an equation that affects one stock. You choose which stock it impacts, then define the equation. The equation should describe what's being added or removed in business terms. For example, a "revenue" flow adds to cash and might be defined as `customers * revenue per customer`. A "payroll" flow subtracts from cash and might be `team size * salary per person`. Each flow needs operands—references to the stocks and parameters it uses. When you create a flow, select its operands carefully to ensure the equation captures the real-world relationship you're modeling. Complex flows can reference multiple operands.
              </p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Step 5: Run a simulation</h3>
              <p className="mb-3">
                Once your model is set up, run a simulation to see how your system evolves. In the simulation panel, specify the number of steps (how many periods to simulate), the time step duration (Δt), and any constraints you want to apply. Start with a moderate number of steps — perhaps 12 to 24 — to see meaningful behavior without overwhelming yourself with data. You can add constraints to keep things realistic (e.g., cash ≥ 0, team size ≥ 1). Click <strong>Simulate</strong> and the results modal opens automatically with charts and a full variable table. The first run usually reveals whether your equations make sense and whether your assumptions are reasonable.
              </p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Step 6: Analyze and iterate</h3>
              <p>
                The simulation results show starting values, ending values, total change, percentage change, and visual charts for each stock. Examine these results critically: Does the behavior match reality? Does growth occur at realistic rates? Do any values become unrealistic? If results don't match your expectations, investigate your equations. Common issues include missing costs, unrealistic growth rates, or feedback loops you didn't account for. Adjust your parameters, refine your flows, or add constraints. Run the simulation again. This iterative process of modeling, testing, and refining is how you build confidence in your model's accuracy and usefulness.
              </p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Step 7: Optimize your model</h3>
              <p className="mb-3">
                Once you have a model you trust, you can use the optimization engine to find the best values for your parameters. Optimization answers questions like: "What parameter combination maximizes profit?" or "How should we adjust our strategy to hit a target?" The optimization engine uses your model structure and constraints to automatically search for optimal solutions. You specify an objective (what you want to maximize or minimize) and the engine computes which parameter changes lead to the best outcomes.
              </p>
              <p style={{ padding: "12px", background: "rgba(251,146,60,0.1)", border: "1px solid rgba(251,146,60,0.3)", borderRadius: "6px", marginTop: "12px" }}>
                The optimization engine currently requires personal coordination to set up and manage. If you're interested in using optimization for your models, please reach out.
              </p>
            </div>
          </div>
          )}
        </section>

        {/* Operations */}
        <section>
          <button
            onClick={() => toggleSection('operations')}
            className="w-full text-left flex items-center justify-between py-3 px-4 rounded-lg hover:bg-white/5 transition-colors"
            style={{ background: expandedSections.operations ? "rgba(var(--fg-rgb),0.05)" : "transparent" }}
          >
            <h2 className="text-2xl font-bold" style={{ color: "var(--fg)" }}>Operations</h2>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              style={{ color: "rgba(var(--fg-rgb),0.68)", transform: expandedSections.operations ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.3s ease" }}>
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
          {expandedSections.operations && (
          <div className="space-y-6 text-sm mt-4 px-4" style={{ color: "rgba(var(--fg-rgb),0.75)", lineHeight: "1.7" }}>

            <div>
              <h3 className="font-semibold mb-3" style={{ color: "var(--accent)" }}>Circuit view</h3>
              <p>
                The default view presents all your models as a live canvas of interactive cards. Each card shows the model name, the most recent operation, its current status — pending, running, completed, or failed — and a compact trajectory chart of the last completed run. You can schedule a new simulation run for any model directly from its card without navigating away. The canvas reflects the state of all your models at a glance, making it easy to see which are active, which have recent results, and which are waiting to run.
              </p>
            </div>

            <div>
              <h3 className="font-semibold mb-3" style={{ color: "var(--accent)" }}>Scheduling a run</h3>
              <p>
                Select any model and open the new operation form. You define the number of steps to simulate, the timestep unit (hourly, daily, weekly, monthly, quarterly, or yearly), the Δt — how many time units each step represents — and optionally a start time and a name. Operations are queued and executed asynchronously: you can schedule multiple runs across different models and they will each execute in turn without any manual intervention. As a run progresses, its card updates in real time. Completed runs become immediately available for calibration, comparison, or further analysis.
              </p>
            </div>

            <div>
              <h3 className="font-semibold mb-3" style={{ color: "var(--accent)" }}>Compare view</h3>
              <p className="mb-3">
                The compare view lets you place up to five models side by side and overlay their trajectories on a single shared chart. Each model occupies a slot assigned a consistent colour — the same colour appears on the chart trace, the legend, and the summary stat card beneath it, so there is never any ambiguity about which line belongs to which model.
              </p>
              <p className="mb-3">
                The chart automatically identifies variables present across all selected models and presents them in a selector ranked by variance, so the most informative variables surface first. Switching variables instantly updates the chart and all stat cards. Each stat card shows the initial value, final value, absolute change, and percentage change for that model&apos;s most recent completed run.
              </p>
              <p>
                The comparison handles partial data gracefully. If one of your selected models has not yet completed a run, its slot shows a pending indicator while the other models render normally. You can add a model before its first run has finished and the chart will fill in as soon as results become available, without any manual refresh.
              </p>
            </div>

          </div>
          )}
        </section>

        {/* Model Calibration */}
        <section>
          <button
            onClick={() => toggleSection('calibration')}
            className="w-full text-left flex items-center justify-between py-3 px-4 rounded-lg hover:bg-white/5 transition-colors"
            style={{ background: expandedSections.calibration ? "rgba(var(--fg-rgb),0.05)" : "transparent" }}
          >
            <h2 className="text-2xl font-bold" style={{ color: "var(--fg)" }}>Model calibration</h2>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              style={{ color: "rgba(var(--fg-rgb),0.68)", transform: expandedSections.calibration ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.3s ease" }}>
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
          {expandedSections.calibration && (
          <div className="space-y-8 text-sm mt-4 px-4" style={{ color: "rgba(var(--fg-rgb),0.75)", lineHeight: "1.7" }}>

            <p>
              Calibration closes the gap between what your model predicted and what actually happened. You provide real measurements — one or more variables at specific points in time — and the tool works out which upstream parameter values to adjust so the simulation would have matched reality more closely. The causal structure of your model stays completely untouched; only the values fed into it change.
            </p>

            <div style={{ background: "rgba(var(--fg-rgb),0.04)", border: "1px solid rgba(var(--fg-rgb),0.1)", borderRadius: "10px", padding: "20px" }}>
              <h3 className="font-semibold mb-4" style={{ color: "var(--fg)", fontSize: "14px", letterSpacing: "0.05em", textTransform: "uppercase" }}>How it works</h3>
              <div className="flex items-start gap-0" style={{ flexWrap: "nowrap", overflowX: "auto" }}>
                {[
                  { step: "01", label: "Pick a simulation", desc: "Choose a completed simulation run as the baseline — the predictions you want to compare against reality." },
                  { step: "02", label: "Add observations", desc: "Enter the real values you measured for any variable, and optionally which step they were measured at." },
                  { step: "03", label: "Analyze", desc: "The engine retraces each parameter's influence through the full causal chain and finds the joint adjustment that minimises the total gap." },
                  { step: "04", label: "Apply", desc: "Select the suggestions you agree with and apply. Changes take effect on the next simulation run." },
                ].map((item, i, arr) => (
                  <div key={item.step} className="flex items-start" style={{ flex: "1 1 0", minWidth: "140px" }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: "11px", color: "rgba(var(--fg-rgb),0.58)", marginBottom: "4px", fontVariantNumeric: "tabular-nums" }}>{item.step}</div>
                      <div style={{ fontWeight: 600, color: "var(--accent)", marginBottom: "6px" }}>{item.label}</div>
                      <div style={{ fontSize: "12px", color: "rgba(var(--fg-rgb),0.6)", lineHeight: "1.5" }}>{item.desc}</div>
                    </div>
                    {i < arr.length - 1 && (
                      <div style={{ padding: "0 12px", paddingTop: "18px", color: "rgba(var(--fg-rgb),0.55)", flexShrink: 0 }}>→</div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Pick a baseline simulation</h3>
              <p>Open <strong style={{ color: "var(--fg)" }}>Model calibration</strong> from any model page. The left panel lists all completed simulation runs for that model — click the one whose predictions you want to compare against observed reality. Each row shows the run name, number of steps, and Δt. The selected run is highlighted in amber.</p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Add observations</h3>
              <p className="mb-3">In the right panel, click <strong style={{ color: "var(--fg)" }}>Add variable</strong> for each measurement you have. Select the variable from the dropdown, enter the value you actually observed in reality, and — optionally — the simulation step at which you measured it. Steps are 1-indexed: step 1 is the first simulation step, step 12 is the twelfth. Leaving the step field empty compares against the simulation's final step.</p>
              <p className="mb-3">As soon as you select a variable, a sparkline of its simulated trajectory appears below the row showing the predicted min, max, and last values. If you specify a step, a marker highlights that position on the sparkline and a <strong style={{ color: "var(--fg)" }}>→ step k: X</strong> label shows the exact value the simulation predicted at that step — so you can see the gap between what the simulation expected and what you actually measured before even running the analysis.</p>
              <p>Adding more observations gives the calibration more constraints to work with. With a single observation the engine has one equation and many unknowns — it can find a solution but it may not be unique. Each additional observation you add tightens the system and produces more reliable suggestions.</p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Run the analysis and read the results</h3>
              <p className="mb-3">Click <strong style={{ color: "var(--fg)" }}>Analyze</strong>. Two result panels appear:</p>
              <p className="mb-2"><strong style={{ color: "var(--fg)" }}>Overall drift gauge</strong> — a ring chart showing the aggregate drift across all observed variables as a single percentage. It uses the root mean square formula: large individual gaps penalise the score more than small ones. The colour codes the severity: green under 5%, amber 5–15%, red above 15%. With only one observed variable, the ring and the per-variable number are identical.</p>
              <p><strong style={{ color: "var(--fg)" }}>Divergence rows</strong> — one row per variable you observed. Each row shows the variable name and type, a drift chart (explained below), the drift percentage, and the direction: <em>over-predicted</em> means the simulation ran higher than reality; <em>under-predicted</em> means reality was higher. The exact simulation value and your observed value are shown on the right.</p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Reading the drift chart</h3>
              <p className="mb-3">Each divergence row contains a small chart that tells the complete drift story visually:</p>
              <div className="space-y-2 mb-3">
                {([
                  ["Trajectory line + gradient area", "The simulation's predicted values over time, shown as a white polyline with a coloured gradient fill underneath. This is the full history of what the model expected to happen."],
                  ["Filled dot (end of trajectory)", "Where the simulation's prediction ended up at the comparison step. This is what the model predicted."],
                  ["Coloured gap zone", "The shaded rectangle between the trajectory endpoint and the observed value. The bigger this zone, the larger the divergence. Its colour matches the drift severity."],
                  ["Ring marker (observed value)", "A hollow ring with a centre dot placed at the level where you actually observed the variable. The gap between the filled dot and the ring IS the drift, made visible."],
                ] as [string, string][]).map(([label, desc]) => (
                  <div key={label} className="flex gap-3">
                    <span className="font-semibold shrink-0" style={{ color: "var(--accent)", minWidth: 200 }}>{label}</span>
                    <span>{desc}</span>
                  </div>
                ))}
              </div>
              <p>When the filled dot and the ring are far apart, the gap is large. When they overlap, the simulation was accurate. The coloured gap zone between them makes this immediately readable without needing to check the numbers.</p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Drift formula</h3>
              <p className="mb-2">Drift is computed as a signed percentage:</p>
              <div style={{ background: "rgba(var(--fg-rgb),0.04)", border: "1px solid rgba(var(--fg-rgb),0.1)", borderRadius: "6px", padding: "10px 14px", fontFamily: "monospace", fontSize: "12px", color: "rgba(var(--fg-rgb),0.7)" }}>
                drift = (predicted − observed) / |observed|
              </div>
              <p className="mt-2">A positive drift means the simulation over-predicted (predicted &gt; observed). A negative drift means the simulation under-predicted. The percentage shown is the absolute value — direction is shown separately by the up or down arrow label.</p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>How suggestions are computed</h3>
              <p className="mb-3">When you click Analyze, the engine re-runs the simulation from scratch with the full computation graph kept in memory. This lets it trace exactly how each parameter's value propagated its influence — step by step, through every intermediate calculation — all the way to the output you observed. For an observation at step 12, it traces through all 12 steps, not just the last one.</p>
              <p className="mb-3">It then builds a joint equation across all parameters and all observations simultaneously: what combination of proportional adjustments minimises the total gap across everything you measured at once? Parameters are compared fairly regardless of their magnitude — a 10% change to a rate of 0.05 and a 10% change to a budget of 5,000,000 are treated as equally costly. Each suggested change is also capped at ±80% of the current value to keep suggestions realistic.</p>
              <p>The result is not a list of independent per-parameter fixes. It is a single jointly optimal solution — the set of changes that, applied together, best explains the full set of observations you provided.</p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Review calibrations</h3>
              <p className="mb-3">The <strong style={{ color: "var(--fg)" }}>Calibrations</strong> panel lists the model variables — stocks and constant parameters — that the engine recommends adjusting, ranked by their share of the total correction.</p>
              <p className="mb-3">Each row shows: the variable's <strong style={{ color: "var(--fg)" }}>current value</strong>, the <strong style={{ color: "var(--fg)" }}>suggested value</strong>, the percentage change required, and an <strong style={{ color: "var(--fg)" }}>influence bar</strong>. The influence % is each variable's proportional share of the total causal correction — all candidates together sum to 100%, so a variable at 74% means it carries 74% of the total pull needed to close the gap. Impact labels (high, medium, low) are rank-based: the top variable is always high, the next two medium, the rest low.</p>
              <p className="mb-3">A yellow warning icon appears next to suggestions that require a very large change. This means the variable has limited leverage — closing the gap through it alone would require an unrealistic adjustment. Prioritise higher-influence variables instead; they produce the same effect with a much smaller change.</p>
              <p className="mb-3">Use the <strong style={{ color: "var(--fg)" }}>min. influence</strong> slider to focus on higher-signal suggestions. The counter shows how many are visible and what share of total influence they represent. If the slider filters everything out, a Reset filter button restores the view.</p>
              <p>Check the boxes next to suggestions you agree with — use <strong style={{ color: "var(--fg)" }}>Select all</strong> to check all visible — then click <strong style={{ color: "var(--fg)" }}>Apply selected</strong>. The values are written to the model and take effect on the next simulation run.</p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>What applying changes</h3>
              <p className="mb-2">Applying a suggestion writes the new value to the model immediately:</p>
              <div className="space-y-1.5">
                {([
                  ["Parameter (constant)", "Updates the constant value used in equations everywhere that parameter appears."],
                  ["Stock", "Updates the initial value — the starting point for the next simulation run. Useful for stocks you control directly (budget, headcount, inventory). It will not fix a wrong flow rate or a missing equation."],
                ] as [string, string][]).map(([label, desc]) => (
                  <div key={label} className="flex gap-3">
                    <span className="font-semibold shrink-0" style={{ color: "var(--accent)", minWidth: 160 }}>{label}</span>
                    <span>{desc}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>When no suggestions appear</h3>
              <p className="mb-2">There are two distinct cases. If the filter slider is set above zero and all suggestions fall below the threshold, a <em>No suggestions above X% influence</em> message appears — drag the slider down or click Reset to see the full list again.</p>
              <p>If no suggestions appear even at 0% filter, the variables you observed are the model's root-level inputs with nothing upstream driving them. Adjust their values directly on the stocks or parameters detail pages and re-simulate.</p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Structural hint</h3>
              <p>If the overall drift exceeds 20%, a <strong style={{ color: "var(--fg)" }}>Structural hint</strong> banner appears at the bottom of the calibrations panel. This means the remaining gap is too large to explain by any combination of parameter adjustments — a causal relationship is likely missing from the model entirely. Applying suggestions will reduce the drift somewhat, but the model needs a new equation or connection before calibration can close the gap fully.</p>
            </div>

            <div style={{ background: "var(--accent-subtle)", border: "1px solid var(--accent-muted)", borderRadius: "8px", padding: "16px 20px" }}>
              <p style={{ margin: 0 }}>
                <strong style={{ color: "var(--fg)" }}>Nothing is applied automatically.</strong>{" "}
                Calibration is always a manual review step. The engine proposes; you decide. Re-run the simulation after applying to see how much the drift improved, then calibrate again if needed.
              </p>
            </div>

          </div>
          )}
        </section>

        {/* Building a Predictive Model */}
        <section>
          <button
            onClick={() => toggleSection('predictive')}
            className="w-full text-left flex items-center justify-between py-3 px-4 rounded-lg hover:bg-white/5 transition-colors"
            style={{ background: expandedSections.predictive ? "rgba(var(--fg-rgb),0.05)" : "transparent" }}
          >
            <h2 className="text-2xl font-bold" style={{ color: "var(--fg)" }}>Building a Predictive Model</h2>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              style={{ color: "rgba(var(--fg-rgb),0.5)", transform: expandedSections.predictive ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.3s ease" }}>
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
          {expandedSections.predictive && (
          <div className="space-y-8 text-sm mt-4 px-4" style={{ color: "rgba(var(--fg-rgb),0.75)", lineHeight: "1.7" }}>
            <p>Once you have a working simulation model, you can train a predictive model directly on its data. It learns the dynamics of your system and can then forecast future states from any starting point — without re-running the full simulation engine. This is useful for fast what-if exploration and for understanding how sensitive your system is to different initial conditions.</p>

            {/* How it works — big picture */}
            <div style={{ background: "rgba(var(--fg-rgb),0.04)", border: "1px solid rgba(var(--fg-rgb),0.1)", borderRadius: "10px", padding: "20px" }}>
              <h3 className="font-semibold mb-4" style={{ color: "var(--fg)", fontSize: "14px", letterSpacing: "0.05em", textTransform: "uppercase" }}>How it works</h3>
              <div className="flex items-start gap-0" style={{ flexWrap: "nowrap", overflowX: "auto" }}>
                {[
                  { step: "01", label: "Build", desc: "Define stocks, flows, and parameters to describe your system." },
                  { step: "02", label: "Simulate", desc: "Run the engine to generate time-series trajectories for all variables." },
                  { step: "03", label: "Train", desc: "Select simulation runs as training data. The model fits in under a second." },
                  { step: "04", label: "Forecast", desc: "Set a starting point and project forward. Each step feeds the next." },
                ].map((item, i, arr) => (
                  <div key={item.step} className="flex items-start" style={{ flex: "1 1 0", minWidth: "140px" }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: "11px", color: "rgba(var(--fg-rgb),0.58)", marginBottom: "4px", fontVariantNumeric: "tabular-nums" }}>{item.step}</div>
                      <div style={{ fontWeight: 600, color: "var(--accent)", marginBottom: "6px" }}>{item.label}</div>
                      <div style={{ fontSize: "12px", color: "rgba(var(--fg-rgb),0.6)", lineHeight: "1.5" }}>{item.desc}</div>
                    </div>
                    {i < arr.length - 1 && (
                      <div style={{ padding: "0 12px", paddingTop: "18px", color: "rgba(var(--fg-rgb),0.55)", flexShrink: 0 }}>→</div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Analytical training callout */}
            <div style={{ background: "var(--accent-subtle)", border: "1px solid var(--accent-muted)", borderRadius: "8px", padding: "16px 20px" }}>
              <p style={{ margin: 0 }}>
                <strong style={{ color: "var(--fg)" }}>Training is analytical, not learned.</strong>{" "}
                The model fits a linear transition matrix directly from your simulation data using linear algebra — no gradient descent, no epochs, no randomness. Training typically completes in under a second regardless of how many variables your model has. The more simulation runs you include as training data, the better the model captures the range of your system's behaviour.
              </p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Step 1: Train the model</h3>
              <p>Open the <strong style={{ color: "var(--fg)" }}>Train Model</strong> panel and select which simulation runs to use as training data. Each run you include gives the model more trajectories to learn from. Click <em>Train</em> — the model fits and saves in under a second, associated with this state.</p>
            </div>
            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Step 2: Open the Playground</h3>
              <p>Navigate to the <strong style={{ color: "var(--fg)" }}>Playground</strong> panel. The model selector lists all trained predictive models for this state. Select the model you just trained. The <strong style={{ color: "var(--fg)" }}>Starting point</strong> section pre-fills with your model's initial values — stocks and parameters are grouped separately for clarity.</p>
            </div>
            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Step 3: Set your starting point</h3>
              <p>The starting point defines where your system is <em>right now</em>. Override any pre-filled value with your current real-world figures. The model projects forward from exactly this state — the more accurate your starting point, the more meaningful the forecast.</p>
            </div>
            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Step 4: Run a prediction</h3>
              <p>Use the <strong style={{ color: "var(--fg)" }}>How many steps into the future?</strong> slider to set your forecast horizon, then click <em>Run prediction</em>. The model generates one predicted state per step autoregressively — each step's output becomes the next step's input. Results are split into <strong style={{ color: "var(--fg)" }}>Stocks</strong> and <strong style={{ color: "var(--fg)" }}>Parameters</strong> sections, each with an interactive chart (X = simulation step, Y = value). Hover over any chart to read the exact value at that step.</p>
            </div>
            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Step 5: Compare models against the simulation</h3>
              <p className="mb-3">The <strong style={{ color: "var(--fg)" }}>Compare vs Simulation</strong> button runs a fresh simulation from the same starting point and overlays every trained model's predictions on top of the ground truth. The dashed white line is the simulation. Each colored line is a model. A <strong style={{ color: "rgba(var(--c-neg-rgb),0.8)" }}>diverged</strong> badge means that model was more than 50% off the simulation at some point for that variable — a quick signal of where to not trust it.</p>
              <p>Use this view before committing to a prediction: if two models have similar Loss scores but one diverges on your key stocks, pick the other. As always,low loss does not guarantee accurate multi-step prediction.</p>
            </div>
            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Understanding the model's nature and limitations</h3>
              <p className="mb-3">The predictive model is, at its core, a <em>compact representation</em> of your simulation's dynamics. It captures the shape and direction of your system's behaviour well, but it is only as good as the training data it was built from — if the simulation runs you trained on happened to sample toward one end of your parameter distributions, the model's forecasts will reflect that.</p>
              <p className="mb-3">The further your starting point deviates from the values seen during training, the wider the error margin becomes. Close to the training distribution, forecasts are reliable guides. Far from it, they are better understood as directional indicators — useful for knowing which variables are likely to grow or contract, but not precise enough to act on specific numbers without cross-checking against a full simulation run.</p>
              <p>For this reason, treat the Playground as a <em>thinking tool</em>, not a measurement instrument. It is at its best when asking "what direction does my system move if I start here?" — and at its worst when you need a precise answer. When precision matters, run the simulation engine. When you need to explore quickly across many starting conditions, the predictive model is the right tool.</p>
            </div>
          </div>
          )}
        </section>

        {/* Structure Graph */}
        <section>
          <button
            onClick={() => toggleSection('structure_graph')}
            className="w-full text-left flex items-center justify-between py-3 px-4 rounded-lg hover:bg-white/5 transition-colors"
            style={{ background: expandedSections.structure_graph ? "rgba(var(--fg-rgb),0.05)" : "transparent" }}
          >
            <h2 className="text-2xl font-bold" style={{ color: "var(--fg)" }}>
              Model graph and scenario overrides
            </h2>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              style={{ color: "rgba(var(--fg-rgb),0.68)", transform: expandedSections.structure_graph ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.3s ease" }}>
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
          {expandedSections.structure_graph && (
          <div className="space-y-8 text-sm mt-4 px-4" style={{ color: "rgba(var(--fg-rgb),0.75)", lineHeight: "1.7" }}>

            <p>
              The <strong style={{ color: "var(--fg)" }}>Model graph</strong> is a live diagram of your model's structure. It shows every stock, parameter, and formula dependency as a node, with arrows indicating which elements feed into which formulas. Unlike the post-simulation Influence Graph, the Model graph reflects your model's current definition — it updates as you add or remove elements.
            </p>
            <p>
              It appears in two places: a <strong style={{ color: "var(--fg)" }}>read-only view</strong> on the model main page (click the graph icon next to Playground), useful for reviewing structure at a glance; and an <strong style={{ color: "var(--fg)" }}>interactive view</strong> inside the Simulation Engine card (click the graph icon in its header), where you can override values before running a simulation.
            </p>

            <div style={{ background: "rgba(var(--fg-rgb),0.04)", border: "1px solid rgba(var(--fg-rgb),0.1)", borderRadius: "10px", padding: "20px" }}>
              <h3 className="font-semibold mb-4" style={{ color: "var(--fg)", fontSize: "14px", letterSpacing: "0.05em", textTransform: "uppercase" }}>Node types</h3>
              <div className="space-y-3">
                {([
                  ["Amber nodes", "Stocks — the accumulating quantities in your model. Their position reflects the value they hold over time."],
                  ["Emerald nodes", "Flows — the rates of change. An arrow from a flow to a stock means that flow directly drives the stock."],
                  ["Violet nodes", "Parameters — constants and computed rules. Arrows show which parameters feed into flows or other parameters."],
                  ["Arrow direction", "A → B means A is referenced inside B's formula. Follow the arrows to trace how any input propagates through the model."],
                ] as [string, string][]).map(([label, desc]) => (
                  <div key={label} className="flex gap-3">
                    <span className="font-semibold shrink-0" style={{ color: "var(--accent)", minWidth: 120 }}>{label}</span>
                    <span>{desc}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Navigating: zoom and pan</h3>
              <p>Use the <strong style={{ color: "var(--fg)" }}>scroll wheel</strong> to zoom in and out. Click and drag on the background to pan. The <strong style={{ color: "var(--fg)" }}>+ / −</strong> buttons in the bottom-right adjust zoom by fixed steps. The <strong style={{ color: "var(--fg)" }}>⊙</strong> button resets the view to fit all nodes. Drag individual nodes to rearrange the layout.</p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Setting scenario overrides</h3>
              <p className="mb-3">Open the interactive graph from the Simulation Engine card and click any stock or parameter node. A small popup appears showing the element's current value and a number input — type your override, then press <strong style={{ color: "var(--fg)" }}>Enter</strong> or click <strong style={{ color: "var(--fg)" }}>Set</strong>. The node turns amber. A count badge on the graph button shows how many overrides are active, and a <strong style={{ color: "var(--fg)" }}>Reset N overrides</strong> button appears at the top of the graph modal.</p>
              <p>Overrides are temporary — they apply only to the next simulation run and do not modify the saved model. This is the fastest way to stress-test assumptions: set an override, run, inspect results, clear, repeat.</p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Clearing overrides</h3>
              <p>Click the amber <strong style={{ color: "var(--fg)" }}>×</strong> badge on any overridden node to clear that specific override. To reset all at once, use the <strong style={{ color: "var(--fg)" }}>Reset N overrides</strong> button in the modal header.</p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Focusing connections</h3>
              <p>Click any node to highlight it and all its direct dependencies — connected arrows brighten and the rest of the graph dims, making it easy to trace which variables feed into which. Click an arrow directly to focus just that connection and its two endpoint nodes. Click the same element again, or click elsewhere, to return to the normal view.</p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Override behaviour with multiple dimensions</h3>
              <p>When your simulation has more than one dimension (N &gt; 1), each dimension still diverges based on its deviation setting — but all dimensions now start from your override value rather than the saved initial value. This means you can ask "what does the spread of outcomes look like if we begin with 10× capital?" and get all N paths anchored at the overridden starting point.</p>
            </div>

            <div style={{ background: "var(--accent-subtle)", border: "1px solid var(--accent-muted)", borderRadius: "8px", padding: "16px 20px" }}>
              <p style={{ margin: 0 }}>
                <strong style={{ color: "var(--fg)" }}>Overrides never touch your saved model.</strong>{" "}
                The initial values, parameter values, and formulas stored in the database are completely untouched by a scenario override run. If you decide a scenario value should become the new default, open the element's detail page and update it there manually.
              </p>
            </div>

          </div>
          )}
        </section>

        {/* Influence Graph */}
        <section>
          <button
            onClick={() => toggleSection('influence_graph')}
            className="w-full text-left flex items-center justify-between py-3 px-4 rounded-lg hover:bg-white/5 transition-colors"
            style={{ background: expandedSections.influence_graph ? "rgba(var(--fg-rgb),0.05)" : "transparent" }}
          >
            <h2 className="text-2xl font-bold" style={{ color: "var(--fg)" }}>
              Simulation Influence Graph
            </h2>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              style={{ color: "rgba(var(--fg-rgb),0.68)", transform: expandedSections.influence_graph ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.3s ease" }}>
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
          {expandedSections.influence_graph && (
          <div className="space-y-8 text-sm mt-4 px-4" style={{ color: "rgba(var(--fg-rgb),0.75)", lineHeight: "1.7" }}>

            <p>
              After running a simulation, Scillion builds an <strong style={{ color: "var(--fg)" }}>Influence Graph</strong> — a causal map of your model. Every stock, flow, and parameter appears as a node. Every arrow shows that one variable appears in another variable's formula, meaning it directly drives its behaviour. The graph is computed from real simulation data: edge direction comes from formula structure, edge colour from the measured influence direction, and edge thickness from the Pearson correlation between the two time-series.
            </p>

            <div style={{ background: "rgba(var(--accent-rgb),0.04)", border: "1px solid rgba(var(--accent-rgb),0.12)", borderRadius: "10px", padding: "20px" }}>
              <h3 className="font-semibold mb-3" style={{ color: "var(--accent)", fontSize: "13px", letterSpacing: "0.05em", textTransform: "uppercase" }}>How influence is measured</h3>
              <p className="mb-3">
                Scillion's simulation engine is fully <strong style={{ color: "var(--fg)" }}>differentiable</strong>. Every formula you write — flows, computed parameters, stock updates — is evaluated as a node in a computational graph where every operation tracks its partial derivatives automatically. This is the same principle behind modern deep learning frameworks, applied directly to your causal dynamics model.
              </p>
              <p className="mb-3">
                When the influence graph is built, the engine performs a <strong style={{ color: "var(--fg)" }}>backward pass</strong> (reverse-mode automatic differentiation) from each target variable back through the entire formula graph. The result for each upstream variable is its <strong style={{ color: "var(--fg)" }}>gradient</strong> — ∂(target) / ∂(variable) — the exact rate at which a small change in that variable propagates to the output at each simulation step. This is not a statistical estimate: it is an analytic derivative computed directly from your equations.
              </p>
              <p>
                Arrow <strong style={{ color: "var(--fg)" }}>colour</strong> reflects the sign of this gradient — blue means the derivative is positive (the two variables move together), red means negative (they move in opposition). Arrow <strong style={{ color: "var(--fg)" }}>thickness</strong> reflects the absolute Pearson correlation between the two variables' full time-series, capturing how strongly they co-vary over the entire simulation horizon. Together these two signals let you distinguish between a variable that <em>drives</em> an outcome (high gradient) and one that merely <em>tracks</em> it (high correlation but low gradient).
              </p>
            </div>

            <div style={{ background: "rgba(var(--fg-rgb),0.04)", border: "1px solid rgba(var(--fg-rgb),0.1)", borderRadius: "10px", padding: "20px" }}>
              <h3 className="font-semibold mb-4" style={{ color: "var(--fg)", fontSize: "14px", letterSpacing: "0.05em", textTransform: "uppercase" }}>How to read the graph</h3>
              <div className="space-y-3">
                {([
                  ["Node colour", "Emerald = stock · Amber = flow · Violet = parameter. Each type has a distinct colour so you can immediately see where the structural elements are."],
                  ["Arrow direction", "An arrow from A → B means A appears in B's formula. Either A is referenced by a flow that fills a stock, or A is part of a computed parameter's equation."],
                  ["Arrow colour", "Blue = positive influence (as A grows, B tends to grow). Red = negative influence (as A grows, B tends to fall). Grey = neutral or no measurable effect."],
                  ["Arrow thickness", "Proportional to |r| — the absolute Pearson correlation between the two variables' time-series. Thick blue arrows are the strongest positive drivers."],
                  ["r (in labels)", "When you click a node, each connected variable shows an r value — the Pearson correlation coefficient. 100% = perfectly correlated, 0% = no linear relationship."],
                ] as [string, string][]).map(([label, desc]) => (
                  <div key={label} className="flex gap-3">
                    <span className="font-semibold shrink-0" style={{ color: "var(--accent)", minWidth: 120 }}>{label}</span>
                    <span>{desc}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Opening the graph</h3>
              <p>Run a simulation and open the results modal. Switch to the <strong style={{ color: "var(--fg)" }}>Graph</strong> tab at the top of the modal. The graph renders automatically — nodes are positioned by a force-directed layout that clusters densely connected variables. If the graph is empty, make sure your model has at least one flow or computed parameter with referenced variables.</p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Navigating: zoom and pan</h3>
              <p className="mb-3">Use the <strong style={{ color: "var(--fg)" }}>scroll wheel</strong> to zoom in and out centred on your cursor. Click and drag on the background to pan the canvas. The <strong style={{ color: "var(--fg)" }}>+ / −</strong> buttons in the bottom-right corner adjust zoom by fixed increments. The <strong style={{ color: "var(--fg)" }}>⊙</strong> button resets the view to fit all nodes.</p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Pinned information labels</h3>
              <p className="mb-3">Click any node to pin a floating label that shows the variable's name, type, initial and final simulation values, total change, and percentage change. The label stays visible until you click the node again to dismiss it. You can pin multiple labels at the same time to compare variables side by side.</p>
              <p>Each label is fully interactive: <strong style={{ color: "var(--fg)" }}>drag</strong> it anywhere on the canvas by clicking and dragging its body. <strong style={{ color: "var(--fg)" }}>Resize</strong> it by dragging any edge or corner — the cursor changes to show which direction you can drag. Minimum size is enforced to keep the content readable.</p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Filtering by variable type</h3>
              <p>The <strong style={{ color: "var(--fg)" }}>Stocks / Flows / Parameters</strong> pill buttons at the top of the graph let you toggle whole categories of nodes on and off. This is useful when a model has many parameters and you want to focus only on the structural dynamics between stocks and flows, or when you want to trace exactly how a single parameter propagates through derived parameters and into flows.</p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Info panel</h3>
              <p>Click the <strong style={{ color: "var(--fg)" }}>ℹ</strong> button in the graph toolbar to open the legend and reading guide. It explains node colours, arrow directions, influence polarity, and edge thickness — useful when sharing the graph with someone unfamiliar with the format.</p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Exporting the graph</h3>
              <p className="mb-3">Two export formats are available from the toolbar:</p>
              <ul className="list-disc list-inside space-y-2 mb-3">
                <li><strong style={{ color: "var(--fg)" }}>PDF/PNG</strong> — captures the current view as a static image. Useful for reports and presentations.</li>
                <li><strong style={{ color: "var(--fg)" }}>Interactive HTML</strong> — downloads a standalone HTML file that contains the full graph with zoom, pan, node-click labels, drag/resize labels, and the info panel — no internet connection required. The exported file is branded with a <em>scillion.com</em> link for easy reference. Share it with stakeholders who need to explore the graph themselves.</li>
              </ul>
              <p>The HTML export captures your current view exactly: any labels you have pinned open, the current zoom level, and the active type filters are all preserved in the exported file.</p>
            </div>

            <div style={{ background: "var(--accent-subtle)", border: "1px solid var(--accent-muted)", borderRadius: "8px", padding: "16px 20px" }}>
              <p style={{ margin: 0 }}>
                <strong style={{ color: "var(--fg)" }}>The graph shows both flow edges and formula edges.</strong>{" "}
                This means you see not only how parameters reach stocks through flows, but also how computed parameters derive from other parameters — the full causal chain is visible. A parameter that is never connected to anything is a leaf (constant) and will appear isolated, which can be a useful signal that it is unused or that a formula reference is missing.
              </p>
            </div>

          </div>
          )}
        </section>

        {/* Vectorization / Monte Carlo Section */}
        <section>
          <button
            onClick={() => toggleSection('vectorization')}
            className="w-full text-left flex items-center justify-between py-3 px-4 rounded-lg hover:bg-white/5 transition-colors"
            style={{ background: expandedSections.vectorization ? "rgba(var(--fg-rgb),0.05)" : "transparent" }}
          >
            <h2 className="text-2xl font-bold" style={{ color: "var(--fg)" }}>
              Vectorization: Monte Carlo simulations and dimensions
            </h2>
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              style={{
                color: "rgba(var(--fg-rgb),0.68)",
                transform: expandedSections.vectorization ? "rotate(180deg)" : "rotate(0deg)",
                transition: "transform 0.3s ease"
              }}
            >
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
          {expandedSections.vectorization && (
          <div className="space-y-4 mt-4">
            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>What are dimensions?</h3>
              <p className="mb-3">
                Setting <strong>Dimensions</strong> to N on a model runs N independent paths in parallel within a single simulation. Each dimension starts from the same initial values and evolves under the same equations, but can diverge based on per-variable deviation. This is useful for:
              </p>
              <ul className="list-disc list-inside mb-3 space-y-1">
                <li>Uncertainty quantification — understanding the spread of possible outcomes</li>
                <li>Scenario analysis — best case, base case, worst case all at once</li>
                <li>Robustness testing — how sensitive is the model to small changes in initial conditions</li>
              </ul>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Per-variable deviation</h3>
              <p className="mb-3">
                Each stock and parameter has its own <strong>Deviation %</strong> field (set when creating or editing the variable of the model). A deviation of 10% means each dimension starts with a value drawn from a normal distribution centred on the initial value with std = 10% of that value. Flows are not directly affected as they are computed from stocks and parameters at every step.
              </p>
              <p className="mb-3">
                A deviation of 0% means all dimensions start from identical initial values and will produce identical trajectories unless some flow or equation introduces stochasticity. The default is 25%.
              </p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Dimension labels</h3>
              <p className="mb-3">
                You can assign a name to each dimension when creating or editing a model. Open the <strong>Labels</strong> section (visible when dimensions &gt; 1) and type a name per dimension — for example "Good scenario", "Base case", "Stress test". Labels are optional: any dimension without a name falls back to D1, D2, … DN automatically.
              </p>
              <p>
                Labels appear wherever dimensions are displayed: the results chart legend, the results table row headers, and CSV exports. They make multi-dimension results immediately readable, especially when each dimension represents a distinct scenario rather than a random draw.
              </p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Dimension deviation offset</h3>
              <p className="mb-3">
                In addition to the per-variable deviation, you can add a <strong>dimension deviation offset</strong> to any individual dimension. Expand <strong>Advanced</strong> under a dimension's label to set it. The effective deviation applied to that dimension is:
              </p>
              <div style={{ background: "rgba(var(--fg-rgb),0.04)", border: "1px solid rgba(var(--fg-rgb),0.1)", borderRadius: "6px", padding: "10px 14px", fontFamily: "monospace", fontSize: "12px", color: "rgba(var(--fg-rgb),0.7)", marginBottom: "12px" }}>
                effective deviation = variable deviation + dimension offset
              </div>
              <p>
                This is additive: a dimension offset of +5% on top of a variable deviation of 10% means that dimension samples from a ±15% spread. Use this to represent scenarios where one path is structurally more volatile or starts further from the baseline than the others.
              </p>
            </div>

            <div className="border-l-2" style={{ borderColor: "var(--accent)", paddingLeft: "20px" }}>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Viewing Monte Carlo results</h3>
              <p className="mb-3">
                After running a multi-dimension simulation, the results modal lets you navigate by <strong>variable</strong>. For each variable of the model (Stock/Parameter) you see all N dimensions as separate lines on the same chart — giving an immediate visual sense of the outcome envelope. Use the ← → arrows to switch between variables.
              </p>
              <ul className="list-disc list-inside mb-3 space-y-1">
                <li>Each line is one dimension — shown by its label if set, or D1, D2, … DN otherwise</li>
                <li>The table shows rows = dimensions, columns = time steps, with total change and % change</li>
                <li>Toggle the legend on/off with the button in the chart header (hidden by default when there are more than 10 dimensions)</li>
              </ul>
            </div>
          </div>
          )}
        </section>

        {/* Examples Section */}
        <section>
          <button
            onClick={() => toggleSection('examples')}
            className="w-full text-left flex items-center justify-between py-3 px-4 rounded-lg hover:bg-white/5 transition-colors"
            style={{ background: expandedSections.examples ? "rgba(var(--fg-rgb),0.05)" : "transparent" }}
          >
            <h2 className="text-2xl font-bold" style={{ color: "var(--fg)" }}>
              Model blueprints (examples)
            </h2>
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              style={{
                color: "rgba(var(--fg-rgb),0.68)",
                transform: expandedSections.examples ? "rotate(180deg)" : "rotate(0deg)",
                transition: "transform 0.3s ease"
              }}
            >
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
          {expandedSections.examples && (
          <div className="space-y-4 mt-4">
            <BlueprintSection blueprintId="supply_chain" handleLoadTemplate={getAccessToken() ? handleLoadTemplate : undefined} />
            <BlueprintSection blueprintId="business_operations" handleLoadTemplate={getAccessToken() ? handleLoadTemplate : undefined} />
            <BlueprintSection blueprintId="saas_growth" handleLoadTemplate={getAccessToken() ? handleLoadTemplate : undefined} />

          </div>
          )}
        </section>

        {/* Best Practices */}
        <section>
          <button
            onClick={() => toggleSection('practices')}
            className="w-full text-left flex items-center justify-between py-3 px-4 rounded-lg hover:bg-white/5 transition-colors"
            style={{ background: expandedSections.practices ? "rgba(var(--fg-rgb),0.05)" : "transparent" }}
          >
            <h2 className="text-2xl font-bold" style={{ color: "var(--fg)" }}>
              Best practices and principles
            </h2>
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              style={{
                color: "rgba(var(--fg-rgb),0.68)",
                transform: expandedSections.practices ? "rotate(180deg)" : "rotate(0deg)",
                transition: "transform 0.3s ease"
              }}
            >
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
          {expandedSections.practices && (
          <div className="space-y-4 text-sm mt-4 px-4" style={{ color: "rgba(var(--fg-rgb),0.75)", lineHeight: "1.7" }}>
            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Start small and expand</h3>
              <p>Build your model incrementally. Begin with 2-3 key stocks and the flows that directly affect them. Run simulations to validate this core behavior matches reality. Then gradually add complexity: new stocks, refined equations, feedback loops. This approach prevents you from getting lost in a complex model and builds understanding gradually.</p>
            </div>
            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Validate against reality</h3>
              <p>Compare your model's output to historical data you have. If your business model predicts that cash grew 50% last year, but it actually grew 30%, your equations need adjustment. The best test of a model is whether it accurately predicts known behavior. Once it does, you can have more confidence in its future predictions.</p>
            </div>
            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Document your assumptions</h3>
              <p>Write descriptions for stocks, flows, and parameters that explain not just what they are, but why you defined them that way. This helps you remember your reasoning months later and lets others understand your thinking. Include data sources: did you base an assumption on industry research, company data, or a rough estimate?</p>
            </div>
            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Test sensitivity</h3>
              <p>Run multiple simulations with slightly different parameters. If changing one parameter by 10% changes your outcome by 100%, that parameter is critical and you should understand it deeply. If changing it barely affects results, it's less important. This sensitivity analysis reveals which assumptions matter most and where you should focus data gathering efforts.</p>
            </div>
            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Use constraints thoughtfully</h3>
              <p>Constraints should reflect real-world limits. A company can't hire negative people, cash can't be negative, and market share can't exceed 100%. These are hard constraints. Soft constraints—like "we won't let cash reserves fall below $50,000"—reflect risk tolerance or policy decisions. Use constraints to prevent unrealistic scenarios and to test how your system responds to limits.</p>
            </div>
            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Iterate, don't predict</h3>
              <p>The value of causal dynamics modeling isn't perfect prediction — the future is inherently uncertain. Rather, the value is in understanding your system's structure and behavior. By building a model, you clarify causal relationships, identify critical assumptions, and gain insight into how different levers affect outcomes. Use simulations to inform decisions, not to predict the future with certainty.</p>
            </div>
          </div>
          )}
        </section>

        {/* Troubleshooting */}
        <section>
          <button
            onClick={() => toggleSection('troubleshooting')}
            className="w-full text-left flex items-center justify-between py-3 px-4 rounded-lg hover:bg-white/5 transition-colors"
            style={{ background: expandedSections.troubleshooting ? "rgba(var(--fg-rgb),0.05)" : "transparent" }}
          >
            <h2 className="text-2xl font-bold" style={{ color: "var(--fg)" }}>
              Common issues and how to fix them
            </h2>
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              style={{
                color: "rgba(var(--fg-rgb),0.68)",
                transform: expandedSections.troubleshooting ? "rotate(180deg)" : "rotate(0deg)",
                transition: "transform 0.3s ease"
              }}
            >
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
          {expandedSections.troubleshooting && (
          <div className="space-y-4 text-sm mt-4 px-4" style={{ color: "rgba(var(--fg-rgb),0.75)", lineHeight: "1.7" }}>
            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Exponential growth that seems unrealistic</h3>
              <p>If a stock grows 100x in just a few steps, your model is missing growth constraints. Real systems have limits: market saturation, capacity constraints, or feedback effects that slow growth. Add parameters that represent these limits, or use constraints to cap unrealistic values. For example, customer acquisition might slow as the market saturates, so make it depend on "available market" rather than just a fixed percentage.</p>
            </div>
            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Values going negative or to zero unexpectedly</h3>
              <p>This often means you have an outflow without a corresponding inflow. For example, if you're subtracting payroll from cash but have no revenue flow, cash will eventually turn negative. Check your flows: do outflows exceed inflows? Are you modeling something unrealistic? You might need to add a missing revenue source, or use a constraint to prevent negative values if that's your business rule.</p>
            </div>
            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Model doesn't match real data</h3>
              <p>Your parameters are probably off. Gather actual historical data and run a simulation of the model backward to see where it diverges from reality. This reveals which assumptions are wrong. Adjust parameters until the model accurately reproduces what actually happened. Only then can you have confidence in forward predictions.</p>
            </div>
            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Feedback loops causing unstable behavior</h3>
              <p>Some systems have reinforcing cycles (like hiring leading to faster growth, which justifies more hiring) or balancing cycles (like growth creating pressure, which requires hiring, which grows costs). These can create oscillations or instability. This is often realistic—business systems do exhibit these behaviors. If it seems wrong, examine whether your time delays are realistic. Does hiring take effect instantly, or does it take months to be productive?</p>
            </div>
            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Can't find the right stocks or flows</h3>
              <p>Step back and think about what you're trying to understand. What quantities matter most? What changes are you concerned about? Stocks should be things you can measure or estimate. Flows should be actions or processes that cause change. If you're having trouble, start with a simple question: "In month 1, what's different from month 0?" The differences you identify are likely your flows and stocks.</p>
            </div>
          </div>
          )}
        </section>

        {/* Advanced Topics */}
        <section>
          <button
            onClick={() => toggleSection('advanced')}
            className="w-full text-left flex items-center justify-between py-3 px-4 rounded-lg hover:bg-white/5 transition-colors"
            style={{ background: expandedSections.advanced ? "rgba(var(--fg-rgb),0.05)" : "transparent" }}
          >
            <h2 className="text-2xl font-bold" style={{ color: "var(--fg)" }}>
              Advanced topics
            </h2>
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              style={{
                color: "rgba(var(--fg-rgb),0.68)",
                transform: expandedSections.advanced ? "rotate(180deg)" : "rotate(0deg)",
                transition: "transform 0.3s ease"
              }}
            >
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
          {expandedSections.advanced && (
          <div className="space-y-4 text-sm mt-4 px-4" style={{ color: "rgba(var(--fg-rgb),0.75)", lineHeight: "1.7" }}>
            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Time delays and delays</h3>
              <p>Real systems often have delays: it takes time to hire and onboard new employees, customer acquisition efforts take weeks to show results, and inventory takes time to reach customers. If you're modeling a system where these delays matter, you might need to explicitly model them with additional stocks. For example, instead of immediately converting marketing spend to customers, you could have a "pipeline" stock that represents prospects not yet converted.</p>
            </div>
            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Nonlinear relationships</h3>
              <p>Many real-world relationships aren't linear. For example, advertising effectiveness often decreases with increasing spend (diminishing returns). If your model should capture these effects, define parameters with formulas that represent nonlinear relationships. You can use multiplication, division, and other operations to create curves that better match reality.</p>
            </div>
            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Scenario analysis and structural overrides</h3>
              <p className="mb-3">The fastest way to explore scenarios is the <strong style={{ color: "var(--fg)" }}>Model graph</strong> — open it from the graph icon in the Simulation Engine card header. Click any stock or parameter node to type a temporary override value. Overrides are highlighted in amber and a count badge appears on the graph icon. When you run the simulation, every overridden element starts from your custom value instead of the saved one — the model itself is never modified.</p>
              <p>This makes it trivial to ask questions like "what happens to cash if we start with 10× the capital?" or "what if our acquisition rate was half?" without touching the model definition. Compare multiple runs side-by-side in the simulation history strip to see the divergence clearly. Clear overrides with the × button on each badge, or reset all at once.</p>
            </div>
            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Linking models</h3>
              <p>If you have multiple models, you might think about how they interact. For example, a customer acquisition model feeds into a revenue model, which feeds into a profitability model. You can build these as separate models and manually connect them, or you can build one comprehensive model that includes all relationships. The tradeoff is simplicity versus completeness.</p>
            </div>
            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Use model structures learned from data patterns</h3>
              <p>
                CURRENTLY IN BETA
              </p>
              <p> 
                Scillion can discover equations from your historical data using the SINDy (<i>Steve L. Brunton</i>) (Sparse Identification of Nonlinear Dynamics) algorithm. This is powerful when you have time-series data but are uncertain about the exact relationships in your model. Instead of manually writing all equations, you can provide historical data and let the algorithm identify candidate equations that explain the observed behavior. The discovered equations are transformed in the output layer to fit in as Stocks, Parameters and Flows in your model after analyzing the data, giving you a data-driven foundation that you can then refine with domain knowledge. This bridges the gap between data-driven and mechanistic modeling: you start with what the data shows, then adjust based on what you know should be true.
              </p>
            </div>
          </div>
          )}
        </section>

        {/* External Data Sources */}
        <section>
          <button
            onClick={() => toggleSection('data_sources')}
            className="w-full text-left flex items-center justify-between py-3 px-4 rounded-lg hover:bg-white/5 transition-colors"
            style={{ background: expandedSections.data_sources ? "rgba(var(--fg-rgb),0.05)" : "transparent" }}
          >
            <h2 className="text-2xl font-bold" style={{ color: "var(--fg)" }}>
              External Data Sources
            </h2>
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              style={{
                color: "rgba(var(--fg-rgb),0.68)",
                transform: expandedSections.data_sources ? "rotate(180deg)" : "rotate(0deg)",
                transition: "transform 0.3s ease"
              }}
            >
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
          {expandedSections.data_sources && (
          <div className="space-y-4 text-sm mt-4 px-4" style={{ color: "rgba(var(--fg-rgb),0.75)", lineHeight: "1.7" }}>
            <p>
              Stocks and parameters can be connected to live external APIs so that the model is seeded with real-world values before each simulation run. When you navigate to a model workspace, Scillion silently fetches the latest value from each connected endpoint and writes it back into the variable — keeping your model grounded in reality without requiring manual updates.
            </p>

            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Connecting a variable</h3>
              <p>
                Open the detail page for any stock or parameter and click the chain-link icon in the header. A modal lets you configure the endpoint URL and, optionally, authentication credentials. Once saved, a teal badge appears below the variable's value showing the source domain. Clicking the badge reveals the full URL and JSON path configured for that source.
              </p>
            </div>

            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Endpoint format</h3>
              <p>
                The endpoint must return either a bare numeric value (e.g. <code style={{ fontFamily: "monospace", fontSize: "0.85em" }}>42.5</code>) or a JSON object. For JSON responses, supply a JSON path expression in the <em>JSON path</em> field (e.g. <code style={{ fontFamily: "monospace", fontSize: "0.85em" }}>data[0].value</code> or the full <code style={{ fontFamily: "monospace", fontSize: "0.85em" }}>$.data[0].value</code> form). Scillion will extract the number at that path and use it as the variable's new value. If no JSON path is given, the entire response body is parsed as a float.
              </p>
            </div>

            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Authentication</h3>
              <p>
                Two authentication methods are supported — use one or neither:
              </p>
              <ul className="list-disc list-inside space-y-1 mt-2 ml-2">
                <li><strong>API key (URL query parameter)</strong> — enter the secret key in the <em>API key</em> field and the query-parameter name (e.g. <code style={{ fontFamily: "monospace", fontSize: "0.85em" }}>apikey</code>) in the <em>Param name</em> field. Scillion injects <code style={{ fontFamily: "monospace", fontSize: "0.85em" }}>?{"{param}"}={"{key}"}</code> into the URL at fetch time so the raw key is never stored in plain text.</li>
                <li><strong>Bearer token</strong> — enter a token in the <em>Bearer token</em> field. Scillion sends it as an <code style={{ fontFamily: "monospace", fontSize: "0.85em" }}>Authorization: Bearer …</code> header.</li>
              </ul>
              <p className="mt-2">
                Both secrets are encrypted with AES-256 (Fernet) before being stored and are stripped from all API responses — they are write-only once saved.
              </p>
            </div>

            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Save & test</h3>
              <p>
                The connect modal includes a <em>Save & test</em> button that immediately fires a live fetch after saving the configuration. If the fetch succeeds, the modal shows the retrieved value in a green banner before closing. If it fails, an error panel appears in the top-right corner describing the problem — allowing you to adjust the URL, path, or credentials without leaving the page.
              </p>
            </div>

            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Connection indicators</h3>
              <p>
                Variables with an active data source are marked throughout the UI: a chain-link icon appears next to the variable name in list views (stocks page, parameters page) and in model workspace cards. On detail pages, the teal source badge is the primary indicator — it shows the source domain and opens a popover with the full configuration when clicked.
              </p>
            </div>

            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Syncing values</h3>
              <p>
                When at least one variable has a data source configured, a <strong>Sync data sources</strong> button appears in the simulation panel. Clicking it fetches the latest value from every connected endpoint in one go and writes the results back into the model. A green toast summarises which variables were updated and what values they received. If any fetch fails, an error panel appears for each affected variable so you can diagnose the issue before running a simulation.
              </p>
            </div>
          </div>
          )}
        </section>

        {/* AI Assistant */}
        <section>
          <button
            onClick={() => toggleSection('assistant')}
            className="w-full text-left flex items-center justify-between py-3 px-4 rounded-lg hover:bg-white/5 transition-colors"
            style={{ background: expandedSections.assistant ? "rgba(var(--fg-rgb),0.05)" : "transparent" }}
          >
            <h2 className="text-2xl font-bold" style={{ color: "var(--fg)" }}>
              AI Assistant
            </h2>
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              style={{
                color: "rgba(var(--fg-rgb),0.68)",
                transform: expandedSections.assistant ? "rotate(180deg)" : "rotate(0deg)",
                transition: "transform 0.3s ease"
              }}
            >
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
          {expandedSections.assistant && (
          <div className="space-y-4 text-sm mt-4 px-4" style={{ color: "rgba(var(--fg-rgb),0.75)", lineHeight: "1.7" }}>
            <p>
              Scillion includes an AI-powered chat assistant that can help you build and refine your models more efficiently. The AI widget is integrated into every model workspace and can help you understand causal dynamics, suggest stocks and flows, write equations, and debug your models.
            </p>

            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>How to use the AI assistant</h3>
              <p>
                The chat widget appears in the bottom-right corner of your model workspace. You can click it to open a conversation . The assistant understands your model context and can help with questions like:
              </p>
              <ul style={{ marginTop: "12px", paddingLeft: "20px", listStyleType: "disc" }}>
                <li style={{ marginBottom: "8px" }}>"What stocks should I define for a subscription business model?"</li>
                <li style={{ marginBottom: "8px" }}>"How do I write an equation for customer acquisition that accounts for market saturation?"</li>
                <li style={{ marginBottom: "8px" }}>"Why is my cash going negative? What's missing?"</li>
                <li style={{ marginBottom: "8px" }}>"Can you suggest parameters for this supply chain operations model?"</li>
                <li style={{ marginBottom: "8px" }}>"Create a stock called 'Cash reserves' with initial value 100000"</li>
              </ul>
            </div>

            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Using AI commands</h3>
              <p>
                The AI assistant supports special commands prefixed with a forward slash:
              </p>
              <ul style={{ marginTop: "12px", paddingLeft: "20px", listStyleType: "disc" }}>
                <li style={{ marginBottom: "8px" }}><strong>/create</strong> — Ask the AI to create new stocks, flows, or parameters based on your description. Example: "/create a stock called 'Customers' starting at 100"</li>
                <li style={{ marginBottom: "8px" }}><strong>/update</strong> — Ask the AI to modify an existing element. Example: "/update the acquisition cost to 75 and change the description to reflect Q3 pricing"</li>
              </ul>
            </div>

            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>Best practices with AI</h3>
              <p>
                Be specific and provide context. Instead of "How do I model revenue?", try "I'm building a SaaS business model with 100 initial customers. How should I model monthly revenue if the average customer pays $1000/month?" The more context you provide, the better the AI can help.
              </p>
              <p style={{ marginTop: "12px" }}>
                Use the AI to accelerate your modeling, but remember that you remain the domain expert. The AI can suggest structures and equations, but you should review and adjust them to match your specific situation and assumptions. The goal is to have a model that you understand and can defend.
              </p>
              <p style={{ marginTop: "12px" }}>
                If AI creates something for you, verify it by running a simulation. Does the behavior make sense? Is the evolution realistic? Use the AI's suggestions as a starting point, then refine based on your knowledge of the system.
              </p>
            </div>

            <div>
              <h3 className="font-semibold mb-2" style={{ color: "var(--accent)" }}>When to use AI vs. manual creation</h3>
              <p>
                Use AI for brainstorming and quick prototyping. When you're uncertain about what stocks and flows you need, the AI can help you think through the structure. For simple models (under 10 elements), you might find it faster to build manually. For complex models (20+ elements), the AI can help you work more efficiently and catch elements you might have missed.
              </p>
              <p style={{ marginTop: "12px" }}>
                Always validate AI-generated equations against your domain knowledge.
              </p>
            </div>
          </div>
          )}
        </section>


        {/* CTA */}
        <section className="text-center py-8">
          <a
            href="/dashboard"
            className="inline-block px-8 py-3 rounded-lg font-semibold transition-all hover:scale-105 text-sm"
            style={{ background: "var(--accent)", color: "var(--bg-base)" }}
          >
            Go to dashboard
          </a>
        </section>

      </div>
    </div>
  );
}
