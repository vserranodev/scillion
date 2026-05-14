# Import all ORM models so SQLAlchemy's mapper registry is complete before any query runs.
# Required in contexts where not all models are transitively imported (e.g. Celery workers).
from models import agent, auxiliary_variable, calibration, flow, predictive_model, simulation, state, stock, user

__all__ = ["agent", "auxiliary_variable", "calibration", "flow", "predictive_model", "simulation", "state", "stock", "user"]
