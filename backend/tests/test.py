import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.append(str(ROOT))

from backend.backend.engine import Model

if __name__ == "__main__":
    model = Model()

    # ---------------------------
    # Stocks
    # ---------------------------
    # Pasamos los objetos directamente a las variables auxiliares más abajo
    population = model.stock("Population", 1000)
    jobs = model.stock("Jobs", 500)
    resources = model.stock("Resources", 10000)

    # ---------------------------
    # Auxiliary Variables (constantes)
    # ---------------------------
    birth_rate_base = model.auxiliary_variable("BirthRateBase", lambda: 0.02)
    death_rate_base = model.auxiliary_variable("DeathRateBase", lambda: 0.01)
    consumption_per_capita = model.auxiliary_variable("ConsumptionPerCapita", lambda: 1.0)
    max_resource_capacity = model.auxiliary_variable("MaxResourceCapacity", lambda: 20000)
    job_creation_factor = model.auxiliary_variable("JobCreationFactor", lambda: 0.05)

    # ---------------------------
    # Auxiliary Variables (derivadas y retroalimentaciones)
    # ---------------------------
    
    # NOTA: Ahora pasamos 'resources' y 'population' (objetos vivos), no su '.value' inicial.
    # El SDK se encarga de extraer el valor actualizado en cada paso.

    birth_rate = model.auxiliary_variable(
        "BirthRate",
        lambda r, br, p: br * (1 - ((p - r) > 0) * (p - r) / r),
        resources, birth_rate_base, population
    )

    death_rate = model.auxiliary_variable(
        "DeathRate",
        lambda r, dr, p: dr * (1 + ((p - r) > 0) * (p - r) / r),
        resources, death_rate_base, population
    )

    employment_rate = model.auxiliary_variable(
        "EmploymentRate",
        lambda j, p: (j / p) * (j / p < 1) + 1 * (j / p >= 1),
        jobs, population
    )

    total_consumption = model.auxiliary_variable(
        "TotalConsumption",
        lambda p, cpc: p * cpc,
        population, consumption_per_capita
    )

    job_creation_rate = model.auxiliary_variable(
        "JobCreationRate",
        lambda jcf, r, emp, p: jcf * p * emp * (r / 10000),
        job_creation_factor, resources, employment_rate, population
    )

    resource_regen_rate = model.auxiliary_variable(
        "ResourceRegenRate",
        lambda r, mrc: 500 + 0.05 * r * (1 - ((r - mrc) > 0) * (r - mrc) / mrc),
        resources, max_resource_capacity
    )

    # ---------------------------
    # Flows
    # ---------------------------
    births_flow = model.flow(
        "BirthsFlow",
        lambda p, br: p * br,
        population, birth_rate
    )

    deaths_flow = model.flow(
        "DeathsFlow",
        lambda p, dr: p * dr,
        population, death_rate
    )

    job_creation_flow = model.flow(
        "JobCreationFlow",
        lambda rate: rate,
        job_creation_rate
    )

    resource_consumption_flow = model.flow(
        "ResourceConsumptionFlow",
        lambda tc: tc,
        total_consumption
    )

    resource_regeneration_flow = model.flow(
        "ResourceRegenerationFlow",
        lambda rr: rr,
        resource_regen_rate
    )

    # ---------------------------
    # Conectar Flows a Stocks
    # ---------------------------
    model.connect(births_flow, population)
    model.connect(deaths_flow, population)
    model.connect(job_creation_flow, jobs)
    model.connect(resource_consumption_flow, resources)
    model.connect(resource_regeneration_flow, resources)

    # ---------------------------
    # Construir y Simular
    # ---------------------------
    state = model.build()
    
    # Aumentamos a 50 pasos para ver mejor la evolución del feedback
    history = state.simulate(10)

    # ---------------------------
    # Graficar resultados
    # ---------------------------
    # El método plot ahora mostrará curvas dinámicas reales
    model.plot(history, title="Dinámica de Población y Recursos (Corregida)")