"use client";

import Link from "next/link";

export default function HomePage() {
  return (
    <main className="min-h-screen" style={{ background: "var(--bg-base)" }}>
      {/* ── Nav ── */}
      <nav
        className="sticky top-0 z-50 backdrop-blur-xl"
        style={{
          background: "rgba(8, 11, 22, 0.8)",
          borderBottom: "1px solid var(--border-subtle)",
        }}
      >
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 h-14">
          <Link href="/" className="flex items-center gap-0.5 text-[15px] font-semibold tracking-tight" style={{ color: "white" }}>
            <span style={{ color: "var(--accent)" }}>*</span>dotvector
          </Link>
          <div className="flex items-center gap-6">
            <Link
              href="/dashboard"
              className="text-[13px] font-medium transition-colors duration-200"
              style={{ color: "white" }}
              onMouseEnter={(e) => (e.currentTarget.style.opacity = "0.7")}
              onMouseLeave={(e) => (e.currentTarget.style.opacity = "1")}
            >
              Dashboard
            </Link>
            <Link
              href="/auth"
              className="rounded-full px-5 py-1.5 text-[13px] font-semibold transition-all duration-200"
              style={{
                background: "var(--accent)",
                color: "var(--bg-base)",
              }}
              onMouseEnter={(e) => (e.currentTarget.style.filter = "brightness(1.15)")}
              onMouseLeave={(e) => (e.currentTarget.style.filter = "none")}
            >
              Sign in
            </Link>
          </div>
        </div>
      </nav>

      {/* ── Hero ── */}
      <section className="relative overflow-hidden">
        {/* Ambient glow */}
        <div
          className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 h-[600px] w-[800px] opacity-[0.07] blur-[120px]"
          style={{ background: "radial-gradient(circle, var(--accent), transparent 70%)" }}
        />

        <div className="relative mx-auto max-w-3xl px-6 pt-28 pb-24 text-center">
          {/* Badge */}
          <div
            className="mx-auto mb-8 inline-flex items-center gap-2.5 rounded-full px-4 py-1.5"
            style={{
              background: "var(--bg-raised)",
              border: "1px solid rgba(212, 168, 67, 0.15)",
            }}
          >
            <span
              className="h-[5px] w-[5px] rounded-full"
              style={{ background: "var(--accent)", boxShadow: "0 0 6px var(--accent)" }}
            />
            <span className="text-[12px] font-medium tracking-wide" style={{ color: "white" }}>
              System Dynamics Engine
            </span>
          </div>

          {/* Headline */}
          <h1
            className="text-[clamp(2.4rem,5.5vw,3.75rem)] font-bold leading-[1.08] tracking-[-0.03em]"
            style={{ color: "white" }}
          >
            Model, simulate &<br />
            <span style={{ color: "var(--accent)" }}>optimize</span> dynamic systems
          </h1>

          {/* Subline */}
          <p
            className="mx-auto mt-5 max-w-md text-[15px] leading-relaxed"
            style={{ color: "white", opacity: 0.75 }}
          >
            Build system dynamics models with stocks, flows and auxiliary variables.
            Run simulations and optimize parameters with autodiff.
          </p>

          {/* CTAs */}
          <div className="mt-10 flex items-center justify-center gap-3">
            <Link
              href="/auth"
              className="rounded-full px-7 py-2.5 text-[13px] font-semibold transition-all duration-200"
              style={{
                background: "var(--accent)",
                color: "var(--bg-base)",
              }}
              onMouseEnter={(e) => (e.currentTarget.style.filter = "brightness(1.15)")}
              onMouseLeave={(e) => (e.currentTarget.style.filter = "none")}
            >
              Get started
            </Link>
            <Link
              href="/dashboard"
              className="rounded-full px-7 py-2.5 text-[13px] font-medium transition-all duration-200"
              style={{
                color: "white",
                border: "1px solid rgba(255,255,255,0.2)",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = "rgba(212, 168, 67, 0.4)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = "rgba(255,255,255,0.2)";
              }}
            >
              Open dashboard
            </Link>
          </div>
        </div>
      </section>

      {/* ── Divider ── */}
      <div className="mx-auto max-w-6xl px-6">
        <div style={{ height: "1px", background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.06) 30%, rgba(255,255,255,0.06) 70%, transparent)" }} />
      </div>

      {/* ── Footer ── */}
      <footer className="pb-10">
        <div className="mx-auto max-w-6xl px-6">
          <div style={{ height: "1px", background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.06) 30%, rgba(255,255,255,0.06) 70%, transparent)" }} />
          <p className="pt-6 text-center text-[12px]" style={{ color: "white", opacity: 0.4 }}>
            © {new Date().getFullYear()} dotvector
          </p>
        </div>
      </footer>
    </main>
  );
}
