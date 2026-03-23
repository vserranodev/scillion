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
    population = model.stock("Population", 350000)
    jobs = model.stock("Jobs", 500)
    resources = model.stock("Resources", 350000)

    # ---------------------------
    # Auxiliary Variables (constantes)
    # ---------------------------
    birth_rate_base = model.auxiliary_variable("BirthRateBase", operands=0.02)
    death_rate_base = model.auxiliary_variable("DeathRateBase", operands=0.01)
    consumption_per_capita = model.auxiliary_variable("ConsumptionPerCapita", operands=1.0)
    max_resource_capacity = model.auxiliary_variable("MaxResourceCapacity", operands=20000)
    job_creation_factor = model.auxiliary_variable("JobCreationFactor", operands=0.05)

    # ---------------------------
    # Auxiliary Variables (derivadas y retroalimentaciones)
    # ---------------------------
    
    # NOTA: Ahora pasamos 'resources' y 'population' (objetos vivos), no su '.value' inicial.
    # El SDK se encarga de extraer el valor actualizado en cada paso.

    birth_rate = model.auxiliary_variable(
        name="BirthRate",
        operation=lambda resources, birth_rate_base, population: 
            birth_rate_base * (1 - ((population - resources) > 0) * 
            (population - resources) / resources),
        operands=[resources, birth_rate_base, population]
    )

    death_rate = model.auxiliary_variable(
        name="DeathRate",
        operation=lambda resources, death_rate_base, population: death_rate_base * (1 + ((population - resources) > 0) * (population - resources) / resources),
        operands=[resources, death_rate_base, population]
    )

    employment_rate = model.auxiliary_variable(
        name="EmploymentRate",
        operation=lambda jobs, population: (jobs / population) * (jobs / population < 1) + 1 * (jobs / population >= 1),
        operands=[jobs, population]
    )

    total_consumption = model.auxiliary_variable(
        name="TotalConsumption",
        operation=lambda population, consumption_per_capita: population * consumption_per_capita,
        operands=[population, consumption_per_capita]
    )

    job_creation_rate = model.auxiliary_variable(
        name="JobCreationRate",
        operation=lambda job_creation_factor, resources, employment_rate, population: 
            job_creation_factor * population * employment_rate * (resources / 10000),
        operands=[job_creation_factor, resources, employment_rate, population]
    )

    resource_regen_rate = model.auxiliary_variable(
        "ResourceRegenRate",
        operation=lambda resources, max_resource_capacity: 500 + 0.05 * resources * (1 - ((resources - max_resource_capacity) > 0) * (resources - max_resource_capacity) / max_resource_capacity),
        operands=[resources, max_resource_capacity]
    )

    # ---------------------------
    # Flows
    # ---------------------------
    births_flow = model.flow(
        "BirthsFlow",
        stock=population,
        operation=lambda population, birth_rate: population * birth_rate,
        operands=[population, birth_rate]
    )

    deaths_flow = model.flow(
        "DeathsFlow",
        stock=population,
        operation=lambda population = population, death_rate = death_rate: population * death_rate,
        operands=[population, death_rate]
    )

    job_creation_flow = model.flow(
        "JobCreationFlow",
        stock=jobs,
        operation=lambda job_creation_rate: job_creation_rate,
        operands=[job_creation_rate]
    )

    resource_consumption_flow = model.flow(
        "ResourceConsumptionFlow",
        stock=resources,
        operation=lambda total_consumption: total_consumption,
        operands=[total_consumption]
    )

    resource_regeneration_flow = model.flow(
        "ResourceRegenerationFlow",
        stock=resources,
        operation=lambda resources, resource_regen_rate: resources * resource_regen_rate,
        operands=[resource_regen_rate]
    )

    # ---------------------------
    # Conectar Flows a Stocks
    # ---------------------------
    model.flow(births_flow, population)
    model.flow(deaths_flow, population)
    model.flow(job_creation_flow, jobs)
    model.flow(resource_consumption_flow, resources)
    model.flow(resource_regeneration_flow, resources)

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