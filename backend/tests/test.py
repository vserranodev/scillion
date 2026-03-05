from pathlib import Path
import sys
import importlib
from ..backend.engine import *

if __name__ == "__main__":
    # 1. ENTRY 
    # We do not instantiate Element() directly here; AuxiliaryVariable handles it.
    # We use an array to test 3 marketing budget scenarios at once.
    marketing_spend = AuxiliaryVariable("Marketing Spend", [1000.0, 2000.0, 5000.0], operation=None)
    
    # Market constants
    conversion_efficiency = AuxiliaryVariable("Conv. Rate", 0.02, operation=None)
    churn_rate = AuxiliaryVariable("Churn Rate", 0.05, operation=None)
    price = AuxiliaryVariable("Price", 50.0, operation=None)
    fixed_cost = AuxiliaryVariable("Fixed Costs", 3000.0, operation=None)
    
    # 2. INITIAL STATES (Stocks)
    # Define initial values. "reset" will restore these values.
    customers = Stock(name="Customers", value=100.0, flows=[])
    cash = Stock(name="Cash", value=20000.0, flows=[])
    
    # 3. BUSINESS LOGIC (Flows)
    # Lambdas receive values extracted automatically by AuxiliaryVariable.update().
    acquisition = Flow("Acquisition", lambda m, c: m * c, [marketing_spend, conversion_efficiency], customers)
    churn = Flow("Churn", lambda cust, rate: -cust * rate, [customers, churn_rate], customers)
    
    revenue = Flow("Revenue", lambda cust, p: cust * p, [customers, price], cash)
    mkt_costs = Flow("Marketing Costs", lambda m: -m, [marketing_spend], cash)
    fix_costs = Flow("Fixed Costs", lambda f: -f, [fixed_cost], cash)
    
    # Attach flows to stocks
    customers.flows = [acquisition, churn]
    cash.flows = [revenue, mkt_costs, fix_costs]
    
    # 4. ENGINE (State)
    # Group everything for the simulation
    state = State(
        stocks=[customers, cash], 
        auxiliary_variables=[acquisition, churn, revenue, mkt_costs, fix_costs]
    )
    
    # 5. SIMULATION
    months = 4
    for t in range(months):
        state.step()
        
    # 6. RESULTS
    # We access .value.value because:
    # stock.value is an Element, and element.value is the NumPy array.
    print("\n" + "="*40)
    print("       RESULTADOS DE DOTVECTOR")
    print("="*40)
    print(f"Marketing inicial (escenarios): {marketing_spend.value.value}")
    print(f"Caja Final (escenarios):        {cash.value.value}")
    
    # 7. OPTIMIZATION / SENSITIVITY
    # Compute gradients from Final Cash
    cash.value.backprop()
    
    print("-" * 40)
    print("ANÁLISIS DE SENSIBILIDAD (Gradientes):")
    print(f"Si subo 1€ en Marketing, la Caja cambia en: {marketing_spend.gradient}")
    print("="*40)