import { getStates } from "@/lib/api";

export default async function DashboardPage() {
  const statesResult = await getStates();
  const states = statesResult.data ?? [];
  const hasError = Boolean(statesResult.error);

  return (
    <main className="min-h-screen bg-zinc-50 p-8 text-zinc-900">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="space-y-1">
          <h1 className="text-3xl font-semibold tracking-tight">DotVector Dashboard</h1>
          <p className="text-sm text-zinc-600">
            API status and current state entities from your FastAPI backend.
          </p>
        </header>

        <section className="grid gap-4 md:grid-cols-3">
          <article className="rounded-xl border border-zinc-200 bg-white p-4">
            <p className="text-xs uppercase tracking-wide text-zinc-500">total_states</p>
            <p className="mt-2 text-2xl font-semibold">{states.length}</p>
          </article>
          <article className="rounded-xl border border-zinc-200 bg-white p-4">
            <p className="text-xs uppercase tracking-wide text-zinc-500">api_connection</p>
            <p className="mt-2 text-2xl font-semibold">{hasError ? "error" : "ok"}</p>
          </article>
          <article className="rounded-xl border border-zinc-200 bg-white p-4">
            <p className="text-xs uppercase tracking-wide text-zinc-500">data_source</p>
            <p className="mt-2 text-sm font-medium text-zinc-700">/api/v1/states</p>
          </article>
        </section>

        <section className="rounded-xl border border-zinc-200 bg-white">
          <div className="border-b border-zinc-200 px-4 py-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-700">states</h2>
          </div>
          {hasError ? (
            <p className="p-4 text-sm text-red-600">
              Unable to load states from backend. Check API server and base URL config.
            </p>
          ) : states.length === 0 ? (
            <p className="p-4 text-sm text-zinc-600">No states found.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-zinc-100 text-left text-zinc-600">
                  <tr>
                    <th className="px-4 py-3 font-medium">id</th>
                    <th className="px-4 py-3 font-medium">name</th>
                    <th className="px-4 py-3 font-medium">description</th>
                    <th className="px-4 py-3 font-medium">created_at</th>
                  </tr>
                </thead>
                <tbody>
                  {states.map((state) => (
                    <tr key={state.id} className="border-t border-zinc-100">
                      <td className="px-4 py-3">{state.id}</td>
                      <td className="px-4 py-3 font-medium">{state.name}</td>
                      <td className="px-4 py-3 text-zinc-600">{state.description ?? "-"}</td>
                      <td className="px-4 py-3 text-zinc-600">{state.created_at ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
