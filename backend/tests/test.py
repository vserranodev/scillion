from src.state import *

if __name__ == "__main__":
    # Lightweight defaults for local runs. You can tune these values as needed.
    months = 4
    enable_visualization = True
    lite_mode = False

    # =========================
    # 1. PARÁMETROS OPTIMIZABLES
    # =========================

    marketing_spend = Element(2000.0, label="Marketing Spend")
    conversion_efficiency = Element(0.02, label="Conversion Rate")
    churn_rate = Element(0.05, label="Churn Rate")

    price = Element(50.0, label="Price per Customer")
    cost_per_customer = Element(10.0, label="Cost per Customer")

    fixed_cost = Element(3000.0, label="Fixed Costs")

    print("Building model...")
    # =========================
    # 2. STOCKS (DIMENSIONS)
    # =========================

    customers = Dimension(
        name="Customers",
        flows=[],
        value=100.0
    )

    cash = Dimension(
        name="Cash",
        flows=[],
        value=20000.0
    )


    # =========================
    # 3. FLOWS
    # =========================

    # Customer acquisition
    acquisition = Flow(
        name="Acquisition",
        operands=[marketing_spend, conversion_efficiency],
        operation=lambda m, c: m * c,
        target=customers
    )


    # Customer churn
    churn = Flow(
        name="Churn",
        operands=[customers, churn_rate],
        operation=lambda cust, rate: -cust * rate,
        target=customers
    )


    # Revenue
    revenue = Flow(
        name="Revenue",
        operands=[customers, price],
        operation=lambda cust, p: cust * p,
        target=cash
    )


    # Variable costs
    variable_costs = Flow(
        name="Variable Costs",
        operands=[customers, cost_per_customer],
        operation=lambda cust, c: -cust * c,
        target=cash
    )


    # Marketing costs
    marketing_costs = Flow(
        name="Marketing Costs",
        operands=[marketing_spend],
        operation=lambda m: -m,
        target=cash
    )


    # Fixed costs
    fixed_costs_flow = Flow(
        name="Fixed Costs",
        operands=[fixed_cost],
        operation=lambda f: -f,
        target=cash
    )


    # Attach flows
    customers.flows = [
        acquisition,
        churn
    ]

    if lite_mode:
        # Keep only the most representative flows to reduce graph size.
        cash.flows = [revenue, fixed_costs_flow]
    else:
        cash.flows = [
            revenue,
            variable_costs,
            marketing_costs,
            fixed_costs_flow
        ]

    print("Model built")

    # =========================
    # 4. STATE ENGINE
    # =========================

    state = State(
        dimensions=[customers, cash],
        variables=customers.flows + cash.flows
    )

    print("Simulating...")


    # =========================
    # 5. SIMULATION
    # =========================

    for t in range(months):
        state.step()

    print("Simulation done")


    # =========================
    # 6. RESULTADOS
    # =========================

    final_cash = cash.value

    print("---- RESULTADOS ----")
    print(f"Clientes finales: {Element.display_scalar(customers.value.value):.2f}")
    print(f"Caja final: {Element.display_scalar(final_cash.value):.2f}")


    # =========================
    # 7. BACKPROP
    # =========================

    final_cash.backprop()

    print("\n---- SENSIBILIDADES ----")

    print(f"dCash/dMarketing = {Element.display_scalar(marketing_spend.gradient):.2f}")
    print(f"dCash/dPrice = {Element.display_scalar(price.gradient):.2f}")
    print(f"dCash/dChurn = {Element.display_scalar(churn_rate.gradient):.2f}")


    # =========================
    # 8. VISUALIZACIÓN
    # =========================

    if enable_visualization:
        visualize_system(final_cash)
    else:
        print("Visualization disabled for faster local execution.")
        print("Set enable_visualization=True to render the graph.")