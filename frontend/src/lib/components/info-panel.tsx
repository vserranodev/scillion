"use client";

import { useState, useEffect } from "react";

export function InfoModal({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const [activeTab, setActiveTab] = useState<"theory" | "tutorial">("theory");

  // Prevent body scroll when modal is open
  useEffect(() => {
    if (isOpen) document.body.style.overflow = "hidden";
    else document.body.style.overflow = "unset";
    return () => { document.body.style.overflow = "unset"; };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-md p-4 animate-in fade-in duration-200">
      {/* Click outside to close */}
      <div className="absolute inset-0" onClick={onClose} />

      {/* Modal Container */}
      <div 
        className="relative w-full max-w-4xl flex flex-col rounded-2xl bg-[#0a0c12] border border-white/10 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200"
        style={{ maxHeight: "85vh" }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/5 bg-white/[0.01]">
          <div className="flex items-center gap-2">
            <span className="text-amber-500 font-bold text-lg">*</span>
            <h2 className="text-white font-bold tracking-wide">Dotvector Engine</h2>
          </div>
          <button
            onClick={onClose}
            className="text-white/40 hover:text-white transition-colors p-1"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>

        {/* Tabs Header */}
        <div className="flex border-b border-white/5 bg-black/20">
          <button
            onClick={() => setActiveTab("theory")}
            className={`flex-1 py-3.5 text-xs font-bold tracking-[0.15em] uppercase transition-all ${
              activeTab === "theory"
                ? "text-amber-500 border-b-2 border-amber-500 bg-white/[0.03]"
                : "text-white/40 hover:text-white/80 hover:bg-white/[0.01]"
            }`}
          >
            1. The Big Picture
          </button>
          <button
            onClick={() => setActiveTab("tutorial")}
            className={`flex-1 py-3.5 text-xs font-bold tracking-[0.15em] uppercase transition-all ${
              activeTab === "tutorial"
                ? "text-primary border-b-2 border-violet-500 bg-white/[0.03]"
                : "text-white/40 hover:text-white/80 hover:bg-white/[0.01]"
            }`}
          >
            2. Quick start guide
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="overflow-y-auto p-6 md:p-8 custom-scrollbar bg-gradient-to-b from-transparent to-white/[0.01]">
          {activeTab === "theory" ? <TheoryContent /> : <TutorialContent />}
        </div>
      </div>
    </div>
  );
}

export function TheoryContent() {
  return (
    <div className="space-y-8 text-white/80 leading-relaxed text-sm">
      <div>
        <h3 className="text-xl font-bold text-white mb-2">Systems thinking & autodifferentiation</h3>
        <p className="text-white/60 mb-6">
          In the real world, nothing happens in isolation; everything is an interconnected system. 
          Dotvector is a mathematical engine designed to simulate these dynamic systems (like the relationship between your budget, customers, and revenue) and <strong>discover which levers you must pull to maximize your results.</strong>
        </p>

        <div className="grid md:grid-cols-3 gap-4 mb-6">
          <div className="p-5 rounded-xl bg-gradient-to-b from-white/[0.03] to-transparent border border-white/5 hover:border-amber-500/30 transition-colors">
            <div className="text-amber-500 mb-3">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="7" width="20" height="14" rx="2" ry="2"/>
                <path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/>
                <line x1="12" y1="12" x2="12" y2="17"/>
                <line x1="9" y1="14.5" x2="15" y2="14.5"/>
              </svg>
            </div>
            <h4 className="font-bold text-white mb-2">Stocks (Accumulators)</h4>
            <p className="text-xs text-white/50">
              Imagine a bathtub. The water it holds is your <strong>Stock</strong>. In business, this is your user base, cash on hand, or inventory. They are the "memory" of the system that accumulates over time.
            </p>
          </div>
          
          <div className="p-5 rounded-xl bg-gradient-to-b from-white/[0.03] to-transparent border border-white/5 hover:border-emerald-500/30 transition-colors">
            <div className="text-emerald-500 text-2xl mb-3">⇄</div>
            <h4 className="font-bold text-white mb-2">Flows (Dynamics)</h4>
            <p className="text-xs text-white/50">
              These are the faucets and drains. An inflow (customer acquisition) fills the stock, while an outflow (churn) empties it. They dictate the mathematical rate of change per unit of time.
            </p>
          </div>

          <div className="p-5 rounded-xl bg-gradient-to-b from-white/[0.03] to-transparent border border-white/5 hover:border-blue-500/30 transition-colors">
            <div className="text-blue-500 text-2xl mb-3">ƒ</div>
            <h4 className="font-bold text-white mb-2">Parameters (Levers)</h4>
            <p className="text-xs text-white/50">
              Variables you control (ad spend, price) or that define your environment (conversion rate). These variables feed into Flows to determine how much "water" enters or leaves.
            </p>
          </div>
        </div>
      </div>
      
      <div className="p-6 rounded-xl bg-gradient-to-br from-primary to-gold border border-white/10 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-32 h-32 bg-amber-500/20 blur-3xl rounded-full mix-blend-screen pointer-events-none" />
        <h4 className="font-bold text-white text-lg mb-3 flex items-center gap-2">
          <span className="text-amber-500">◈</span> Autodifferentiation
        </h4>
        <p className="text-sm text-white/70 mb-4">
          In a standard simulation, finding out how Price affects your Final Cash requires guessing or running thousands of trials. 
          Dotvector builds a hidden <strong>Computational Graph</strong> in the background. Every mathematical operation "remembers" its origin.
        </p>
        <p className="text-sm text-white/70 mb-4">
          Once the simulation ends, the engine travels back in time, calculating the exact contribution of every element in the model, this is, the gradient. to the final result. In milliseconds, the optimizer knows exactly in which direction and with what force to move your variables to reach your goal.
        </p>
        
      </div>
    </div>
  );
}
export function TutorialContent() {
  return (
    <div className="space-y-8 text-white/80 leading-relaxed text-sm">
      <div className="border-b border-white/5 pb-4">
        <h3 className="text-xl font-bold text-white mb-2">System Construction Guide</h3>
        <p className="text-white/60">
          Building a simulation model in Dotvector follows a logical flow from left to right. 
          Follow these steps to define, simulate, and optimize your business or physical system.
        </p>
      </div>

      <div className="space-y-4 relative before:absolute before:inset-y-0 before:left-[1.35rem] before:w-px before:bg-white/5 pl-2">
        
        {/* Step 1: Stocks */}
        <div className="relative pl-12 py-4">
          <div className="absolute left-0 top-4 w-10 h-10 rounded-full bg-[#0a0c12] border border-amber-500/30 text-amber-500 flex items-center justify-center font-bold font-mono text-sm z-10 shadow-[0_0_15px_rgba(245,158,11,0.1)]">1</div>
          <h4 className="font-bold text-white text-base">Initialize your Stocks</h4>
          <p className="text-xs text-white/50 mt-2 mb-3">
            <strong>What is a Stock?</strong> It is an accumulation, a "container" that holds a value at a specific point in time. 
            Stocks are the only elements that have "memory" from one step to the next.
          </p>
          <div className="bg-white/[0.02] border border-white/5 rounded-lg p-3 space-y-2">
            <p className="text-[11px] text-white/40 uppercase tracking-widest font-bold">Examples:</p>
            <ul className="list-disc list-inside text-xs text-white/60 space-y-1">
              <li><code className="text-amber-400/90 font-mono">Cash</code>: The total money in your bank.</li>
              <li><code className="text-amber-400/90 font-mono">Inventory</code>: The number of items in your warehouse.</li>
            </ul>
          </div>
        </div>

        {/* Step 2: Parameters */}
        <div className="relative pl-12 py-4">
          <div className="absolute left-0 top-4 w-10 h-10 rounded-full bg-[#0a0c12] border border-blue-500/30 text-blue-500 flex items-center justify-center font-bold font-mono text-sm z-10 shadow-[0_0_15px_rgba(59,130,246,0.1)]">2</div>
          <h4 className="font-bold text-white text-base">Set the parameters (auxiliary variables) of your model</h4>
          <p className="text-xs text-white/50 mt-2 mb-3">
            <strong>What are Parameters?</strong> These are the "levers" of your system. They can be fixed constants (inputs) or formulas that calculate intermediate values (auxiliary variables).
          </p>
          <div className="bg-white/[0.02] border border-white/5 rounded-lg p-3 space-y-3">
            <div>
              <p className="text-[11px] text-blue-400/60 uppercase tracking-widest font-bold">Fixed inputs (Constants):</p>
              <p className="text-[11px] text-white/40 mt-1">Variables you can tweak manually or via the Optimizer.</p>
              <code className="block mt-1 text-[11px] text-blue-300/80 font-mono">marketing_budget = 5000</code>
            </div>
            <div>
              <p className="text-[11px] text-blue-400/60 uppercase tracking-widest font-bold">Formulas (Auxiliary):</p>
              <p className="text-[11px] text-white/40 mt-1">Values that depend on other variables.</p>
              <code className="block mt-1 text-[11px] text-blue-300/80 font-mono">CPV = marketing_budget / total_views</code>
            </div>
          </div>
        </div>

        {/* Step 3: Flows */}
        <div className="relative pl-12 py-4">
          <div className="absolute left-0 top-4 w-10 h-10 rounded-full bg-[#0a0c12] border border-emerald-500/30 text-emerald-500 flex items-center justify-center font-bold font-mono text-sm z-10 shadow-[0_0_15px_rgba(16,185,129,0.1)]">3</div>
          <h4 className="font-bold text-white text-base">Map the Flow Dynamics</h4>
          <p className="text-xs text-white/50 mt-2 mb-3">
            <strong>What is a Flow?</strong> Flows define the rate of change. They are the "valves" that fill up stocks and the "leaks" that drain them. <strong>A Stock can only change if a Flow is connected to it.</strong>
          </p>
          <div className="bg-white/[0.02] border border-white/5 rounded-lg p-3">
            <p className="text-[11px] text-emerald-400/60 uppercase tracking-widest font-bold mb-2">Connecting Logic:</p>
            <div className="space-y-2 text-xs text-white/60">
              <p>1. Name the flow (e.g., <span className="text-emerald-400 font-mono">new_customers</span>).</p>
              <p>2. Select the target stock (e.g., <span className="text-amber-400 font-mono">Users</span>).</p>
              <p>3. Write the rate formula: <code className="bg-black/30 px-1 rounded text-emerald-300/80 font-mono">budget * conversion_rate</code>.</p>
            </div>
          </div>
        </div>

        {/* Step 4: Engines */}
        <div className="relative pl-12 py-4">
          <div className="absolute left-0 top-4 w-10 h-10 rounded-full bg-[#0a0c12] border border-violet-500/30 text-violet-500 flex items-center justify-center font-bold font-mono text-sm z-10 shadow-[0_0_15px_rgba(139,92,246,0.1)]">4</div>
          <h4 className="font-bold text-white text-base">Execute a simulation & optimization</h4>
          <p className="text-xs text-white/50 mt-2 mb-4">
            Now that the system is mapped, use the engines at the bottom to generate insights.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg border border-violet-500/20 bg-violet-500/[0.03]">
              <p className="text-[11px] font-bold text-violet-400 uppercase mb-1">Simulation</p>
              <p className="text-[10px] text-white/50">Run a "Forward Pass" to see the projected state of your stocks over time (e.g., 12 months).</p>
            </div>
            <div className="p-3 rounded-lg border border-violet-500/20 bg-violet-500/[0.03]">
              <p className="text-[11px] font-bold text-violet-400 uppercase mb-1">Optimization</p>
              <p className="text-[10px] text-white/50">Pick a target (Maximize Cash) and let the Gradient Descent engine find the best parameter values.</p>
            </div>
          </div>
        </div>

        {/* Step 5: Patterns (SINDy) */}
        <div className="relative pl-12 py-4">
          <div className="absolute left-0 top-4 w-10 h-10 rounded-full bg-[#0a0c12] border border-pink-500/30 text-pink-500 flex items-center justify-center font-bold font-mono text-sm z-10 shadow-[0_0_15px_rgba(236,72,153,0.1)]">5</div>
          <h4 className="font-bold text-white text-base">Pattern recognition from data (BETA)</h4>
          <p className="text-xs text-white/50 mt-2 mb-3">
            <strong>You don't know how to model the equations of your system?</strong> If you have historical data but don't know the underlying equation, use the <strong className="text-pink-400/90">Pattern recognition</strong> tool (powered by the SINDy algorithm).
          </p>
          
          <div className="bg-white/[0.02] border border-pink-500/10 rounded-lg p-4 space-y-1">
            <div className="flex items-start gap-3">
              <p className="text-[11px] text-white/60">
                <strong>How it works:</strong> You provide a CSV of historical observations. The Sindy algorithm searches for mathematical combinations of your variables that best explain each "variables" of the dataset change.
              </p>
            </div>
            <div className="flex items-start gap-3">
              <p className="text-[11px] text-white/60">
                <strong>Sparse identification:</strong> It looks for the simplest possible equations that explain each "variable's" change, but no simpler than that (Okham's razor). It filters out "noise" to find the true signal.
              </p>
            </div>
            <div className="flex items-start gap-3">
              <p className="text-[11px] text-white/60">
                <strong>Auto-modeling:</strong> Once a pattern is found, you can apply the discovered equation (linear combination) directly to your <em>Flows</em>. DotVector's AI assistant can help you write in the process.
              </p>
            </div>
                        <div className="flex items-start gap-3">
              <p className="text-[11px] text-white/60">
                <strong>Error measurment:</strong> When you run the SINDy algorithm, as any model, it will have some error. The error is the difference between the predicted change (from the discovered equations) and the actual change (from the data). A lower error means a better fit, but be careful with overfitting. Anyways, the error is measured using the R2 (R squared, R**2) method. If the algorithm doesn't find a sufficient good model greater than R2 threshold (0.8 by default), it will not return anything.
              </p>
          </div>
        </div>

      </div>
    </div>
      
      <div className="mt-4 pt-6 border-t border-white/5 text-center">
        <p className="text-[10px] text-white/30 italic">Tip: If a formula highlights in red, check that all variable names are spelled correctly.</p>
      </div>
    </div>
  );
}