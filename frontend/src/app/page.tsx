import Link from "next/link";

export default function HomePage() {
  return (
    <main className="min-h-screen bg-zinc-50 p-8 text-zinc-900">
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="space-y-1">
          <h1 className="text-3xl font-semibold tracking-tight">DotVector</h1>
        </header>

        <section className="rounded-xl border border-zinc-200 bg-white p-6">
          <p className="text-sm text-zinc-600">
            Start by signing in or creating an account, then access your states in the dashboard.
          </p>
          <div className="mt-4 flex gap-3">
            <Link
              href="/auth"
              className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white"
            >
              Auth
            </Link>
            <Link
              href="/dashboard"
              className="rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium text-zinc-800"
            >
              Dashboard
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
