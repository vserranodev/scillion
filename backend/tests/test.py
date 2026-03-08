from ..backend.engine import Model

if __name__ == "__main__":
    model = Model()

    # Stocks
    population = model.stock("Population", 1000)
    jobs = model.stock("Jobs", 500)
    resources = model.stock("Resources", 10000)

    # Auxiliary variables
    birth_rate = model.auxiliary_variable("BirthRate", lambda r: 0.02 * (r/10000), resources)
    death_rate = model.auxiliary_variable("DeathRate", lambda r: 0.01 * (20000/r), resources)
    consumption_per_capita = model.auxiliary_variable("ConsumptionPerCapita", lambda: 1.0)
    employment_rate = model.auxiliary_variable("EmploymentRate", lambda j, p: j/p if p > 0 else 0, jobs, population)

    # Flows
    births = model.flow("Births", lambda p, br: p*br, population, birth_rate)
    deaths = model.flow("Deaths", lambda p, dr: p*dr, population, death_rate)
    job_creation = model.flow("JobCreation", lambda p, r: 0.05 * p * (r/10000), population, resources)
    resource_consumption = model.flow("ResourceConsumption", lambda p, c: p*c, population, consumption_per_capita)
    resource_regeneration = model.flow("ResourceRegeneration", lambda r: 500 + 0.05*r, resources)

    # Connect flows to stocks
    model.connect(births, population)
    model.connect(deaths, population)
    model.connect(job_creation, jobs)
    model.connect(resource_consumption, resources)
    model.connect(resource_regeneration, resources)

    # Build the state
    state = model.build()

    # Simulate 50 steps
    history = state.simulate(50)

    # Plot results
    model.plot(history)