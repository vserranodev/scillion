import sys
import logging
import numpy as np
import matplotlib.pyplot as plt
from pysindy import SINDy, STLSQ, PolynomialLibrary, SmoothedFiniteDifference, FiniteDifference
from pysindy.differentiation import SINDyDerivative
from pysindy.optimizers import EnsembleOptimizer
from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import StandardScaler
import ast
import re
from collections.abc import Callable

logger = logging.getLogger(__name__)

class Element: 
    def __init__(self, value, operands: tuple = (), operation: str | None = "", label=""):
        self.value = np.asarray(value, dtype=np.float64)
        self.operands = tuple(operands)
        self.operation = operation
        self.gradient = np.zeros_like(self.value, dtype=np.float64)
        self.backpropagation = lambda: None
        self.label = label


    def __add__(self, other):
        other = other if isinstance(other, Element) else Element(other)
        output = Element(
            self.value + other.value, 
            operands=(self, other), 
            operation="+", 
            label=f"{self.label} + {other.label}"
            )

        def backward():
            self.gradient += Element.shape_gradient(output.gradient, self.value.shape)
            other.gradient += Element.shape_gradient(output.gradient, other.value.shape)

        output.backpropagation = backward
        return output

    def __radd__(self, other):
        return self + other

    #iadd dunder method MUST BE USED ONLY FOR OPTIMIZATION, NOT FOR EQUATIONS, because it 
    # doesn't create a new Element object, it modifies the existing one. AND IF USED IN EQUATIONS
    # WE MIGHT LOSE TRACK OF THE COMPUTATIONAL GRAPH.
    
    def __iadd__(self, other):
        other_value = other.value if isinstance(other, Element) else other
        
        self.value += np.asarray(other_value, dtype=np.float64)
        
        self.operands = ()
        self.operation = None
        
        return self 

    def __mul__(self, other):
        other = other if isinstance(other, Element) else Element(other)
        output = Element(
            self.value * other.value,
            operands=(self, other),
            operation="*",
            label=f"{self.label} * {other.label}"
        )

        def backward():
            grad_self = other.value * output.gradient
            grad_other = self.value * output.gradient
            self.gradient += Element.shape_gradient(grad_self, self.value.shape)
            other.gradient += Element.shape_gradient(grad_other, other.value.shape)

        output.backpropagation = backward
        return output

    def __rmul__(self, other):
        return self * other

    def __sub__(self, other):
        other = other if isinstance(other, Element) else Element(other)
        output = Element(
            self.value - other.value,
            operands=(self, other),
            operation="-",
            label=f"{self.label} - {other.label}"
        )
        def backward():
            self.gradient += Element.shape_gradient(output.gradient, self.value.shape)
            other.gradient += Element.shape_gradient(-output.gradient, other.value.shape)

        output.backpropagation = backward
        return output

    def __rsub__(self, other):
        return Element(other) - self

    def __neg__(self):
        output = Element(-self.value, operands=(self,), operation="neg", label=f"-{self.label}")

        def backward():
            self.gradient += Element.shape_gradient(-output.gradient, self.value.shape)

        output.backpropagation = backward
        return output

    def __abs__(self):
        output = Element(np.abs(self.value), operands=(self,), operation="abs", label=f"abs({self.label})")

        def backward():
            grad_self = np.sign(self.value) * output.gradient
            self.gradient += Element.shape_gradient(grad_self, self.value.shape)

        output.backpropagation = backward
        return output

    def __truediv__(self, other):
        other = other if isinstance(other, Element) else Element(other)
        output = Element(
            self.value / other.value,
            operands=(self, other),
            operation="/",
            label=f"{self.label} / {other.label}"
        )

        def backward():
            grad_self = output.gradient / other.value
            grad_other = (-self.value / (other.value**2)) * output.gradient
            self.gradient += Element.shape_gradient(grad_self, self.value.shape)
            other.gradient += Element.shape_gradient(grad_other, other.value.shape)

        output.backpropagation = backward
        return output

    def __rtruediv__(self, other):
        return Element(other) / self

    def __pow__(self, other):
        other = other if isinstance(other, Element) else Element(other)
        output = Element(
            self.value**other.value,
            operands=(self, other),
            operation="**",
            label=f"{self.label} ** {other.label}"
        )
        def backward():
            grad_self = other.value * (self.value ** (other.value - 1)) * output.gradient
            self.gradient += Element.shape_gradient(grad_self, self.value.shape)

            valid_base = self.value > 0
            other_grad = np.where(valid_base, output.value * np.log(self.value) * output.gradient, 0.0)
            other.gradient += Element.shape_gradient(other_grad, other.value.shape)

        output.backpropagation = backward
        return output

    def __rpow__(self, other):
        return Element(other) ** self

    def __bool__(self):
        """
        Why is this method necessary?
        In this SDK, comparison operators (==, >, <, etc.) do not return a standard 
        Python True/False. Instead, they return a new 'Element' object containing 
        a NumPy array of 1.0s and 0.0s. This is what allows logic to be 
        "differentiable" and tracked within the computational graph.
        
        The Problem:
        If when using the SDK we write 'if a == b:', Python internally calls __bool__ to decide 
        whether to enter the block. By default, Python would evaluate any existing 
        Element object as 'True', regardless of its internal values. This leads 
        to a slient and catastrophic bug in simulations.
        
        The Solution:
        We explicitly raise a ValueError. This forces the user to choose between:
        1. Python Logic: Using `(a == b).value.all()` to get a single boolean.
        2. Differentiable Logic: Using `(a == b)` as a multiplier in an equation 
           (e.g., `stateless * (stateful > 0)`).
        """
        raise ValueError(
            "The truth value of an Element is ambiguous. "
            "Use `(a == b).value.all()` for Python logic, "
            "or use it directly in mathematical equations for differentiable logic."
        )

    def log(self):
        value = np.log(np.maximum(self.value, 1e-15))
        output = Element(value, operands=(self,), operation="log", label=f"log({self.label})")

        def backward():
            gradient = (1.0 / np.maximum(self.value, 1e-15)) * output.gradient
            self.gradient += Element.shape_gradient(gradient, self.value.shape)

        output.backpropagation = backward
        return output

    def tanh(self):
        function = np.tanh(self.value)
        output = Element(function, operands=(self, ), label="tanh")

        def backward():
            grad_self = (1 - function**2) * output.gradient
            self.gradient += Element.shape_gradient(grad_self, self.value.shape)

        output.backpropagation = backward
        return output

    def __gt__(self, other):
        other = other if isinstance(other, Element) else Element(other)
        output = Element(
            (self.value > other.value).astype(np.float64), 
            operands=(self, other), 
            operation=">", 
            label=f"({self.label} > {other.label})"
        )
        return output

    def __lt__(self, other):
        other = other if isinstance(other, Element) else Element(other)
        output = Element(
            (self.value < other.value).astype(np.float64), 
            operands=(self, other), 
            operation="<", 
            label=f"({self.label} < {other.label})"
        )
        return output

    def __ge__(self, other):
        other = other if isinstance(other, Element) else Element(other)
        output = Element(
            (self.value >= other.value).astype(np.float64), 
            operands=(self, other), 
            operation=">=", 
            label=f"({self.label} >= {other.label})"
        )
        return output

    def __le__(self, other):
        other = other if isinstance(other, Element) else Element(other)
        output = Element(
            (self.value <= other.value).astype(np.float64), 
            operands=(self, other), 
            operation="<=", 
            label=f"({self.label} <= {other.label})"
        )
        return output

    def __eq__(self, other):
        other = other if isinstance(other, Element) else Element(other)
        output = Element(
            (self.value == other.value).astype(np.float64), 
            operands=(self, other), 
            operation="==", 
            label=f"({self.label} == {other.label})"
        )
        return output

    def __ne__(self, other):
        other = other if isinstance(other, Element) else Element(other)
        output = Element(
            (self.value != other.value).astype(np.float64), 
            operands=(self, other), 
            operation="!=", 
            label=f"({self.label} != {other.label})"
        )
        return output

    def backprop(self):
        graph = []
        visited = set()

        def computational_graph(node):
            node_id = id(node)
            if node_id not in visited:
                visited.add(node_id)
                for operand in node.operands:
                    computational_graph(operand)
                graph.append(node)

        computational_graph(self)
        for node in graph:
            node.gradient = np.zeros_like(node.value, dtype=np.float64)

        self.gradient = np.ones_like(self.value, dtype=np.float64)
        
        for node in reversed(graph):
            node.backpropagation()

    @staticmethod
    def shape_gradient(gradient, target_shape):
        """
        Reshape a backward gradient to match the original operand shape.

        Why is this function needed?
        - In forward pass, NumPy broadcasting can expand an operand.
        - In backward pass, the gradient arriving from the output may therefore
          have a larger shape than the original operand.
        - This method "undoes" that expansion by summing the broadcasted axes.

        Example:
        - Original operand shape: ()
        - Upstream gradient shape: (3,)
        - Result after shaping: () with value equal to the sum of 3 entries.
        """
        gradient = np.asarray(gradient, dtype=np.float64)

        # If gradient has extra leading dimensions, collapse them first.
        # This handles cases like grad=(2, 3, 4) for target=(3, 4).
        while gradient.ndim > len(target_shape):
            gradient = gradient.sum(axis=0)

        # 2) For axes where original target had size 1, sum that axis back.
        #    This is how we reverse NumPy broadcasting along singleton axes.
        for axis, size in enumerate(target_shape):
            if size == 1 and gradient.shape[axis] != 1:
                gradient = gradient.sum(axis=axis, keepdims=True)

        # 3) Return with the exact target shape expected by the operand.
        return gradient.reshape(target_shape)

    def __repr__(self):
        result = f"Label: {self.label}, Value: {self.value}"
        if self.operands:
            result += f", Operands: {self.operands}"
        if self.operation is not None:
            result += f", Operation: {self.operation}"
        return result

class Stateless:
    """Stateless parameter — recomputes its value each step from its operation, or holds a constant if operation is None."""
    def __init__(self, name: str, operation: Callable | None = None, operands=None):
        self.name = name
        self.operation = operation
        self.operands = operands if isinstance(operands, (list, tuple)) else [operands]

        if operation is None:
            if not self.operands or self.operands[0] is None:
                raise ValueError(f"Stateless parameter '{name}' with no operation requires at least one operand as its constant value.")
            value = self.operands[0]
            self.value = value if isinstance(value, Element) else Element(value, label=self.name)
        else:
            self.operands = [
                operand if isinstance(operand, Stateless) or (
                    hasattr(operand, "value") and not isinstance(operand, Element)
                )
                else Stateless(name=f"{self.name}_coefficient_{index}", operands=[operand], operation=None)
                for index, operand in enumerate(self.operands)
            ]
            
            self.update()

    def update(self, operands=None, attach_graph=False):
        if self.operation is None:
            return self.value

        if operands is not None:
            _operands = operands if isinstance(operands, (list, tuple)) else [operands]
            self.operands = [
                operand if isinstance(operand, Stateless) or (
                    hasattr(operand, "value") and not isinstance(operand, Element)
                )
                else Stateless(name=f"{self.name}_coefficient_{index}", operands=[operand], operation=None)
                for index, operand in enumerate(_operands)
            ]
        
        values = [
            operand if isinstance(operand, Element) 
            else (operand.value if hasattr(operand, "value") else operand) 
            for operand in self.operands
        ]

        value = self.operation(*values)

        if attach_graph:
            self.value = value if isinstance(value, Element) else Element(value, label=self.name)
        else:
            raw_value = value.value if isinstance(value, Element) else value
            self.value = Element(raw_value, label=self.name)

    @property
    def gradient(self):
        return self.value.gradient

# class StatefulRate(Stateless): # PREVIOUSLY, FLOWS
#     """Stateless parameter — recomputed each step from its formula, or constant if formula is None."""
#     def __init__(self, name: str, operation: callable, operands):
#         super().__init__(name=name, operation=operation, operands=operands)

class Stateful:
    """Stateful parameter — retains value across steps and integrates its net-rate operation over time."""
    def __init__(self, name, value, operation=None, operands=None):
        self.name = name
        self.initial_value = value if isinstance(value, Element) else Element(value, label=name)
        self.value = self.initial_value
        self.operation = operation      # callable | None — net rate of change
        self.operands = operands or []
        self.reset()

    def integrate(self, dt=1.0, attach_graph=False):
        if self.operation is None:
            return

        operand_values = [operand.value if hasattr(operand, "value") else operand for operand in self.operands]
        rate = self.operation(*operand_values)
        new_value = self.value + (rate if isinstance(rate, Element) else Element(rate, label=self.name)) * dt

        if attach_graph:
            self.value = new_value
        else:
            self.value = Element(new_value.value, label=self.name)

    def reset(self, detach=True):
        """Resets to initial value to prepare for a new simulation run."""
        if detach:
            self.value = Element(self.initial_value.value.copy(), label=self.name)
        else:
            self.value = self.initial_value

    @property
    def gradient(self):
        return self.value.gradient

class State:
    def __init__(self, stateful_parameters, stateless_parameters, dimensionality=1, deviations: dict | None = None, labels: list | None = None, dimension_deviations: list | None = None):
        self.stateful_parameters = stateful_parameters if isinstance(stateful_parameters, list) else [stateful_parameters]
        self.labels = labels
        self.dimension_deviations = dimension_deviations
        self.dimensionality = dimensionality
        stateless_parameter_list = stateless_parameters if isinstance(stateless_parameters, list) else [stateless_parameters]

        def get_deviation(parameter_name):
            return (deviations or {}).get(parameter_name, 0.0)

        def compute_dimension_deviations(parameter_deviation: float | list, size: int) -> np.ndarray:
            raw = np.array(parameter_deviation, dtype=np.float64) if isinstance(parameter_deviation, list) else None
            if raw is not None:
                combined = raw + np.array(self.dimension_deviations, dtype=np.float64) if self.dimension_deviations else raw
                flat = combined.reshape(-1)
                if flat.shape[0] != size:
                    logger.warning(
                        "Deviation list length %d does not match dimensionality %d — resizing.",
                        flat.shape[0], size,
                    )
                    flat = np.resize(flat, size)
                return flat
            axis_deviations: list[float] = self.dimension_deviations or []
            return np.array([
                float(parameter_deviation) + (float(axis_deviations[index]) if axis_deviations else 0.0)
                for index in range(size)
            ], dtype=np.float64)

        if dimensionality > 1:
            for stateful_parameter in self.stateful_parameters:
                parameter_deviation = get_deviation(stateful_parameter.name)
                per_dimension_deviations = compute_dimension_deviations(parameter_deviation, dimensionality)

                initial_values = getattr(stateful_parameter, "initial_values", None)
                if initial_values is not None:
                    base_value = np.array(initial_values, dtype=np.float64).reshape(-1)
                    if base_value.shape[0] != dimensionality:
                        base_value = np.resize(base_value, dimensionality)
                else:
                    base_value = np.ones(dimensionality) * stateful_parameter.initial_value.value

                deviated_value = (
                    np.random.normal(base_value, np.abs(base_value) * per_dimension_deviations)
                    if np.any(per_dimension_deviations > 0) else base_value.copy()
                )
                stateful_parameter.initial_value = Element(deviated_value, label=stateful_parameter.name)
                stateful_parameter.reset()

            for stateless_parameter in stateless_parameter_list:
                if stateless_parameter.operation is None:
                    parameter_deviation = get_deviation(stateless_parameter.name)
                    per_dimension_deviations = compute_dimension_deviations(parameter_deviation, dimensionality)

                    initial_values = getattr(stateless_parameter, "values", None)
                    if initial_values is not None:
                        base_value = np.array(initial_values, dtype=np.float64).reshape(-1)
                        if base_value.shape[0] != dimensionality:
                            base_value = np.resize(base_value, dimensionality)
                    else:
                        base_value = np.ones(dimensionality) * stateless_parameter.value.value

                    stateless_parameter.value = Element(
                        np.random.normal(base_value, np.abs(base_value) * per_dimension_deviations)
                        if np.any(per_dimension_deviations > 0) else base_value.copy(),
                        label=stateless_parameter.name
                    )

            for stateless_parameter in self._topological_order(stateless_parameter_list):
                if stateless_parameter.operation is not None:
                    stateless_parameter.update()

        self.stateless_parameters = self._topological_order(stateless_parameter_list)

    def _topological_order(self, stateless_parameter_list):
        ordered = []
        visited = set()

        def visit(stateless_parameter):
            if stateless_parameter not in visited:
                visited.add(stateless_parameter)
                if hasattr(stateless_parameter, "operands"):
                    for operand in stateless_parameter.operands:
                        if isinstance(operand, Stateless):
                            visit(operand)
                ordered.append(stateless_parameter)

        for stateless_parameter in stateless_parameter_list:
            visit(stateless_parameter)
        return ordered

    def step(self, dt=1.0, attach_graph=False):
        for stateless_parameter in self.stateless_parameters:
            stateless_parameter.update(attach_graph=attach_graph)

        for stateful_parameter in self.stateful_parameters:
            stateful_parameter.integrate(dt=dt, attach_graph=attach_graph)

    def simulate(self, steps, dt=1.0, attach_graph=False, constraints: dict | None = None, embed: bool = False):
        parameter_names = [parameter.name for parameter in self.stateful_parameters + self.stateless_parameters]
        seen, duplicates = set(), set()
        for parameter_name in parameter_names:
            if parameter_name in seen:
                duplicates.add(parameter_name)
            seen.add(parameter_name)
        if duplicates:
            raise ValueError(f"Duplicate parameter names in state — each parameter must have a unique name. Duplicates: {sorted(duplicates)}")

        history = {}
        for stateful_parameter in self.stateful_parameters:
            history[stateful_parameter.name] = [display_value(stateful_parameter.value.value)]
        for stateless_parameter in self.stateless_parameters:
            if "_coefficient_" not in stateless_parameter.name:
                history[stateless_parameter.name] = [display_value(stateless_parameter.value.value)]

        for _ in range(steps):
            self.step(dt, attach_graph=attach_graph)

            if constraints:
                for stateful_parameter in self.stateful_parameters:
                    if stateful_parameter.name in constraints:
                        boundaries = constraints[stateful_parameter.name]
                        if "min" in boundaries:
                            stateful_parameter.value.value = np.maximum(stateful_parameter.value.value, boundaries["min"])
                        if "max" in boundaries:
                            stateful_parameter.value.value = np.minimum(stateful_parameter.value.value, boundaries["max"])

                for stateless_parameter in self.stateless_parameters:
                    if stateless_parameter.name in constraints:
                        boundaries = constraints[stateless_parameter.name]
                        if "min" in boundaries:
                            stateless_parameter.value.value = np.maximum(stateless_parameter.value.value, boundaries["min"])
                        if "max" in boundaries:
                            stateless_parameter.value.value = np.minimum(stateless_parameter.value.value, boundaries["max"])

            for stateful_parameter in self.stateful_parameters:
                history[stateful_parameter.name].append(display_value(stateful_parameter.value.value))
            for stateless_parameter in self.stateless_parameters:
                if "_coefficient_" not in stateless_parameter.name:
                    history[stateless_parameter.name].append(display_value(stateless_parameter.value.value))

        if embed:
            from backend.embeddings import Embedding
            parameter_names = (
                [stateful_parameter.name for stateful_parameter in self.stateful_parameters]
                + [stateless_parameter.name for stateless_parameter in self.stateless_parameters if "_coefficient_" not in stateless_parameter.name]
            )
            return history, Embedding.builder(history, parameter_names, dimensionality=self.dimensionality)
        return history

    def optimize(self, steps, target_parameter, tunable_parameters, mode, learning_rate=0.001, epochs=20, dt=1.0,
                 beta=0.9, beta_=0.999, epsilon=1e-8):

        for tunable_parameter in tunable_parameters:
            if tunable_parameter.operation is not None:
                raise ValueError(
                    f"Parameter '{tunable_parameter.name}' has an operation and cannot be optimized. "
                    f"Only constant parameters (no operation) are valid optimization targets."
                )

        direction = 1.0 if mode == "maximize" else -1.0

        mean     = [np.zeros_like((tp.initial_value if isinstance(tp, Stateful) else tp.value).value) for tp in tunable_parameters]
        variance = [np.zeros_like((tp.initial_value if isinstance(tp, Stateful) else tp.value).value) for tp in tunable_parameters]

        epoch_history = {target_parameter.name: []}
        for tunable_parameter in tunable_parameters:
            epoch_history[tunable_parameter.name] = []

        tunable_stateful_names = {p.name for p in tunable_parameters if isinstance(p, Stateful)}

        for epoch in range(epochs):
            for stateful_parameter in self.stateful_parameters:
                stateful_parameter.reset(detach=stateful_parameter.name not in tunable_stateful_names)

            self.simulate(steps=steps, dt=dt, attach_graph=True)

            epoch_history[target_parameter.name].append(display_value(target_parameter.value.value))
            for tunable_parameter in tunable_parameters:
                optimized = tunable_parameter.initial_value if isinstance(tunable_parameter, Stateful) else tunable_parameter.value
                epoch_history[tunable_parameter.name].append(display_value(optimized.value))

            target_parameter.value.backprop()

            t = epoch + 1
            for index, tunable_parameter in enumerate(tunable_parameters):
                optimized = tunable_parameter.initial_value if isinstance(tunable_parameter, Stateful) else tunable_parameter.value
                grad = direction * optimized.gradient

                mean[index] = beta * mean[index] + (1 - beta) * grad
                variance[index] = beta_ * variance[index] + (1 - beta_) * grad ** 2

                mean_hat = mean[index] / (1 - beta ** t)
                variance_hat = variance[index] / (1 - beta_ ** t)

                # iadd MUST BE USED ONLY FOR OPTIMIZATION, NOT FOR EQUATIONS
                optimized += learning_rate * mean_hat / (np.sqrt(variance_hat) + epsilon)
                optimized.gradient = np.zeros_like(optimized.gradient)

        return epoch_history


def display_value(value):
    if value is None:
        return 0.0
    array = np.asarray(value, dtype=np.float64)
    array = np.where(np.isfinite(array), array, 0.0)
    if array.size == 1:
        return float(array.reshape(-1)[0])
    return array.tolist()


class Patterns:
    def __init__(self, model):
        self.model = model

    def fit_sindy(
        self,
        data,
        epsilon=1e-2,
        feature_library=PolynomialLibrary(degree=3),
        optimizer=STLSQ(threshold=1e-1, max_iter=20),
        differentiation_method=None,
        time_step=1,
    ):
        # ── Clean & validate ─────────────────────────────────────────────────
        df = (
            data.select_dtypes(include="number")
            .replace([float("inf"), float("-inf")], float("nan"))
            .dropna()
        )
        df = df.loc[:, df.nunique() > 1]  # drop constants

        if df.empty or df.shape[1] == 0:
            raise ValueError("No usable data after cleaning (all NaN, Inf, or constant columns).")

        # ── 1. Isolation Forest outlier removal (≥50 rows) ───────────────────
        if len(df) >= 50:
            mask = IsolationForest(contamination=0.05, random_state=42).fit_predict(df.values) == 1
            removed = int((~mask).sum())
            if removed:
                logger.info("fit_sindy: IsolationForest removed %d/%d rows", removed, len(df))
            df = df[mask].reset_index(drop=True)
            if df.empty:
                raise ValueError("All rows flagged as outliers by IsolationForest. Check data quality.")

        # ── 2. Multicollinearity — drop one of each pair with |r| > 0.98 ─────
        if df.shape[1] > 1:
            upper = df.corr().abs().where(np.triu(np.ones(df.shape[1], dtype=bool), k=1))
            collinear = [c for c in upper.columns if (upper[c] > 0.98).any()]
            if collinear:
                logger.warning("fit_sindy: dropping collinear columns %s", collinear)
                df = df.drop(columns=collinear)
            if df.shape[1] == 0:
                raise ValueError("All columns are near-perfectly correlated.")

        columns = [c.replace(" ", "_") for c in df.columns]

        # ── 3. Scale to O(1) ─────────────────────────────────────────────────
        # Threshold-based optimizers (STLSQ) zero out coefficients below `threshold`.
        # Without scaling, variables on different magnitudes cause real small-coefficient
        # terms to be dropped and large ones kept regardless of dynamics.
        scaler = StandardScaler()
        x = scaler.fit_transform(df.to_numpy(dtype=float))

        # ── 4. Differentiation method ─────────────────────────────────────────
        # spline: best general choice for noisy real-world data (smooth, handles non-uniform t).
        # trend_filtered: better for coarse/non-stationary series (piecewise polynomial, total variation).
        # Explicit caller override always wins.
        if differentiation_method is None:
            if time_step > 1:
                differentiation_method = SINDyDerivative(kind="trend_filtered", order=0, alpha=1e-2)
                logger.info("fit_sindy: dt=%.4g → trend_filtered", time_step)
            else:
                differentiation_method = SINDyDerivative(kind="spline", s=1.0)
                logger.info("fit_sindy: dt=%.4g → spline(s=1.0)", time_step)

        # ── 5. Ensemble SINDy (E-SINDy) ──────────────────────────────────────
        # Bootstrap-subsample the data across n_models fits. Terms that survive in
        # ≥ inclusion_threshold fraction of models are kept; the rest are noise artifacts.
        # unbias=True: after thresholding, refit OLS on the surviving support to recover
        # unbiased coefficient magnitudes (avoids L1-shrinkage of real coefficients).
        base_optimizer = STLSQ(threshold=optimizer.threshold if hasattr(optimizer, "threshold") else 0.1,
                               unbias=True, normalize_columns=False)
        ensemble_optimizer = EnsembleOptimizer(
            opt=base_optimizer,
            bagging=True,
            n_models=50,
            n_subset=max(int(len(x) * 0.8), 10),
        )

        sindy = SINDy(optimizer=ensemble_optimizer, feature_library=feature_library,
                      differentiation_method=differentiation_method, discrete_time=False)
        try:
            sindy.fit(x, t=time_step, feature_names=columns)
        except Exception as e:
            logger.warning("fit_sindy: ensemble fit failed (%s) — retrying with plain STLSQ + FiniteDifference", e)
            sindy = SINDy(optimizer=base_optimizer, feature_library=feature_library,
                          differentiation_method=FiniteDifference(), discrete_time=False)
            sindy.fit(x, t=time_step, feature_names=columns)
        
        score = sindy.score(x, t=time_step)

        # Equations keyed by parameter name (column)
        equations = {}
        features = [feature.replace(" ", "*").replace("^", "**") for feature in sindy.get_feature_names()]
        stateful_parameters = [self.model.stateful_parameters[column] for column in columns]

        mapping = {f"x{index}": column_name for index, column_name in enumerate(columns)}

        for index, column in enumerate(columns):
            stateless_parameters = []
            terms = []

            for coefficient, feature in zip(sindy.coefficients()[index], features):
                if abs(coefficient) < epsilon:
                    continue
                # We assign the feature to a new variable to avoid modifying the original
                # item during the for loop

                _feature = feature
                for key, value in mapping.items():
                    _feature = re.sub(rf'\b{key}\b', value, _feature)

                # Pending to expand more types of operations within the PySINDy feature_library
                feature_reformat = _feature.replace("**", "__pow__").replace("*", "_by_").replace(" ", "")

                if feature == "1":
                    coefficient_name = f"{column}_coefficient"
                else:
                    coefficient_name = f"{column}_{feature_reformat}_coefficient"

                stateless_parameter = self.model.stateless(coefficient_name, None, float(coefficient))
                stateless_parameters.append(stateless_parameter)

                if feature == "1":
                    terms.append(stateless_parameter.name)
                else:
                    terms.append(f"{stateless_parameter.name} * {_feature}")

            if len(terms) == 0:
                logger.warning("fit_sindy: column '%s' has no terms above epsilon — skipped", column)
                continue

            expression = " + ".join(terms).replace("+ -", "- ")
            logger.debug("fit_sindy: column=%s terms=%d expr_len=%d", column, len(terms), len(expression))


            _prev_limit = sys.getrecursionlimit()
            sys.setrecursionlimit(max(_prev_limit, len(terms) * 200 + 1000))
            try:
                code = compile(ast.parse(expression, mode="eval"), filename="<sindy>", mode="eval")
            finally:
                sys.setrecursionlimit(_prev_limit)

            # We compile the expression to a lambda function that evaluates the expression with the given arguments
            names = columns + [stateless_parameter.name for stateless_parameter in stateless_parameters]

            # 2. La Lambda une todos los nombres con todos los valores (args)
            operation = lambda *args, code=code, names=names: (
                eval(
                    code,
                    {"__builtins__": {}},
                    dict(zip(names, args)) 
                )
            )
            stateful_parameter = self.model.stateful_parameters[column]
            stateful_parameter.operation = operation
            stateful_parameter.operands = stateful_parameters + stateless_parameters

            equations[column] = expression

        return {
            "score": float(score),
            "coefficients": sindy.coefficients().tolist(),
            "equations": equations,
        }


class Model:
    def __init__(self, patterns: Patterns | None = None):
        self._patterns = patterns if patterns is not None else Patterns(self)
        self.stateful_parameters = {}
        self.stateless_parameters = {}

    def stateful(self, name: str, initial_value):
        stateful_parameter = Stateful(name, initial_value)
        self.stateful_parameters[name] = stateful_parameter
        return stateful_parameter

    def stateless(self, name: str, operation: callable = None, operands=None):
        stateless_parameter = Stateless(name, operation=operation, operands=operands)
        self.stateless_parameters[name] = stateless_parameter
        return stateless_parameter

    def patterns(self, data):
        self._patterns.fit_sindy(data)

    def build(self):
        return State(
            stateful_parameters=list(self.stateful_parameters.values()),
            stateless_parameters=list(self.stateless_parameters.values())
        )

    def plot(self, history, title="Model simulation"):
        # good luck plotting the whole thing
        plt.figure(figsize=(10, 6))
        for name, values in history.items():
            arr = np.asarray(values)

            if arr.ndim == 1:
                plt.plot(arr, label=name)

            elif arr.ndim == 2:
                for index in range(arr.shape[1]):
                    plt.plot(arr[:, index], label=f"{name}_{index}")
        
        plt.title(title)
        plt.xlabel("Steps")
        plt.ylabel("Value")
        plt.legend()
        plt.grid(True, alpha=0.3)
        plt.show()
