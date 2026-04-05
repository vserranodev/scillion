import numpy as np
import matplotlib.pyplot as plt
from pysindy import SINDy, STLSQ, PolynomialLibrary, SmoothedFiniteDifference, FiniteDifference
import ast
import re

class Element:
    def __init__(self, value, operands: tuple = (), operation: str = None, label=""):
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

    # 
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
           (e.g., `flow * (stock > 0)`).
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

        # If gradient has extra leading Stocks, collapse them first.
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

class AuxiliaryVariable:
    """In system dynamics, this is an AUXILIARY VARIABLE"""
    def __init__(self, name: str, operation: callable=None, operands=None):
        self.name = name
        self.operation = operation
        self.operands = operands if isinstance(operands, (list,tuple)) else [operands]

        if operation is None:
            if not self.operands or self.operands[0] is None:
                raise ValueError("AuxiliaryVariable requires at least one operand.")
            value = self.operands[0]
            self.value = value if isinstance(value, Element) else Element(value, label=self.name)
        else:
            self.operands = [
                operand if isinstance(operand, AuxiliaryVariable) or (
                    hasattr(operand, "value") and not isinstance(operand, Element)
                )
                else AuxiliaryVariable(name=f"{self.name}_coefficient_{index}", operands=[operand], operation=None)
                for index, operand in enumerate(self.operands)
            ]
            
            self.update()

    def update(self, operands=None, attach_graph=False):
        if self.operation is None:
            return self.value

        if operands is not None:
            _operands = operands if isinstance(operands, (list, tuple)) else [operands]
            self.operands = [
                operand if isinstance(operand, AuxiliaryVariable) or (
                    hasattr(operand, "value") and not isinstance(operand, Element)
                )
                else AuxiliaryVariable(name=f"{self.name}_coefficient_{index}", operands=[operand], operation=None)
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

class Flow(AuxiliaryVariable):
    """Specific type of variable that represents a rate of change that affects the value of the Stock class"""
    # We call the initialization method of the Variable class to access the Flows attributes
    def __init__(self, name: str, operation: callable, operands):
        super().__init__(name=name, operation=operation, operands=operands)

class Stock:
    """In system dynamics, this is a STOCK"""
    def __init__(self, name, value, flows):
        self.name = name
        self.initial_value = value if isinstance(value, Element) else Element(value, label=name)
        self.value = self.initial_value
        self.flows = flows if isinstance(flows, list) else ([flows] if flows else [])
        self.reset()


    def integrate(self, dt= 1.0, attach_graph=False):
        if not self.flows: 
            return 

        new_element = self.value + sum(flow.value * dt for flow in self.flows)

        if attach_graph:
            # Option to optimize, mmaintaining the full graph
            self.value = new_element
        else:
            # Option to simulate: We "reset" history saving only the number
            # We use .value to get a new Element without the history
            self.value = Element(new_element.value, label=self.name)

    def reset(self):
        """This function resets the Stock value to its 
        initial value to prepare it for a new simulation"""
        self.value = Element(self.initial_value.value.copy(), label=self.name)

class State:
    def __init__(self, stocks, auxiliary_variables, dimensionality=1, randomness=0.0):
        self.dimensionality = dimensionality
        self.randomness = randomness
        self.stocks = stocks if isinstance(stocks, list) else [stocks]
        aux_list = auxiliary_variables if isinstance(auxiliary_variables, list) else [auxiliary_variables]
        if dimensionality > 1:
            for stock in self.stocks:
                base_value = stock.initial_value.value
                if randomness > 0:
                    # Apply randomness: normal distribution around base_value with std = base_value * randomness
                    vectorized_value = np.random.normal(base_value, abs(base_value) * randomness, dimensionality)
                else:
                    vectorized_value = np.ones(dimensionality) * base_value
                stock.initial_value = Element(vectorized_value, label=stock.name)
                stock.reset()
            for aux in aux_list:
                if aux.operation is None:
                    base_value = aux.value.value
                    if randomness > 0:
                        vectorized_value = np.random.normal(base_value, abs(base_value) * randomness, dimensionality)
                    else:
                        vectorized_value = np.ones(dimensionality) * base_value
                    aux.value = Element(vectorized_value, label=aux.name)
            for flow in [f for s in self.stocks for f in s.flows]:
                flow.update()
        self.auxiliary_variables = self._topological_order(aux_list)

    def _topological_order(self, aux_variables):
            ordered = []
            visited = set()
            def visit(v):
                if v not in visited:
                    visited.add(v)
                    if hasattr(v, 'operands'):
                        for op in v.operands:
                            if isinstance(op, AuxiliaryVariable): 
                                visit(op)
                    ordered.append(v)

            for aux_variable in aux_variables:
                visit(aux_variable)
            return ordered

    @property
    def flows(self):
        return [flow for stock in self.stocks for flow in stock.flows]

    def step(self, dt=1.0, attach_graph=False):
        for aux_variable in self.auxiliary_variables:
            aux_variable.update(attach_graph=attach_graph)

        for stock in self.stocks:
            for flow in stock.flows:
                flow.update(attach_graph=attach_graph)

        for stock in self.stocks:
            stock.integrate(dt, attach_graph=attach_graph)

        for stock in self.stocks:
            for flow in stock.flows:
                flow.update(attach_graph=attach_graph)

    def simulate(self, steps, dt=1.0, attach_graph=False, constraints: dict=None):
        # Initialize history with stocks
        history = {stock.name: [display_value(stock.value.value)] for stock in self.stocks}
        flows = {flow for stock in self.stocks for flow in stock.flows}

        # Initialize history with parameters (aux variables)
        for aux_variable in self.auxiliary_variables:
            if "_operand_" not in aux_variable.name:
                history[aux_variable.name] = [display_value(aux_variable.value.value)]

        for flow in flows:
            history[flow.name] = [display_value(flow.value.value)]

        for _ in range(steps):
            self.step(dt, attach_graph=attach_graph)

            if constraints:
                # Apply constraints to stocks
                for stock in self.stocks:
                    if stock.name in constraints:
                        boundaries = constraints[stock.name]
                        if "min" in boundaries:
                            stock.value.value = np.maximum(stock.value.value, boundaries["min"])
                        if "max" in boundaries:
                            stock.value.value = np.minimum(stock.value.value, boundaries["max"])

                # Apply constraints to auxiliary variables
                for aux_var in self.auxiliary_variables:
                    if aux_var.name in constraints:
                        boundaries = constraints[aux_var.name]
                        if "min" in boundaries:
                            aux_var.value.value = np.maximum(aux_var.value.value, boundaries["min"])
                        if "max" in boundaries:
                            aux_var.value.value = np.minimum(aux_var.value.value, boundaries["max"])

                # Apply constraints to flows
                
                for flow in flows:
                    if flow.name in constraints:
                        boundaries = constraints[flow.name]
                        if "min" in boundaries:
                            flow.value.value = np.maximum(flow.value.value, boundaries["min"])
                        if "max" in boundaries:
                            flow.value.value = np.minimum(flow.value.value, boundaries["max"])

            # Append stock values
            for stock in self.stocks:
                history[stock.name].append(display_value(stock.value.value))

            # Append parameter values
            for aux_variable in self.auxiliary_variables:
                if "_operand_" not in aux_variable.name:
                    history[aux_variable.name].append(display_value(aux_variable.value.value))

            # Append flow values
            for flow in flows:
                history[flow.name].append(display_value(flow.value.value))

        return history

    def optimize(self, steps, target_stock, parameters, mode, learning_rate=0.01, epochs=20, dt=1.0,
                 beta=0.9, beta_=0.999, epsilon=1e-8):

        for parameter in parameters:
            if parameter.operation is not None:
                raise ValueError(
                    f"Parameter '{parameter.name}' has an operation and cannot be optimized. "
                    f"Only leaf variables (constants/coefficients) are valid optimization targets."
                )

        direction = 1.0 if mode == "maximize" else -1.0

        # Adam optimizer state: first moment (mean) and second moment (variance) per parameter
        mean = [np.zeros_like(parameter.value.value) for parameter in parameters]
        variance = [np.zeros_like(parameter.value.value) for parameter in parameters]

        epoch_history = {target_stock.name: []}
        for parameter in parameters:
            epoch_history[parameter.name] = []

        for epoch in range(epochs):
            for stock in self.stocks:
                stock.reset()

            self.simulate(steps=steps, dt=dt, attach_graph=True)

            epoch_history[target_stock.name].append(display_value(target_stock.value.value))
            for parameter in parameters:
                epoch_history[parameter.name].append(display_value(parameter.value.value))

            target_stock.value.backprop()

            t = epoch + 1
            for index, parameter in enumerate(parameters):
                grad = direction * parameter.gradient

                # Update biased first and second moment estimates
                mean[index] = beta * mean[index] + (1 - beta) * grad
                variance[index] = beta_ * variance[index] + (1 - beta_) * grad ** 2

                # Bias-corrected estimates
                mean_hat = mean[index] / (1 - beta ** t)
                variance_hat = variance[index] / (1 - beta_ ** t)

                # iadd MUST BE USED ONLY FOR OPTIMIZATION, NOT FOR EQUATIONS
                parameter.value += learning_rate * mean_hat / (np.sqrt(variance_hat) + epsilon)
                parameter.value.gradient = np.zeros_like(parameter.value.gradient)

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
        time_step=1
        ):
        if differentiation_method is None:
            differentiation_method = SmoothedFiniteDifference()

        dataframe = data.select_dtypes(include="number").replace([float("inf"), float("-inf")], float("nan")).dropna()

        if dataframe.empty:
            raise ValueError(
                "All simulation data contains invalid values (NaN or Inf). "
                "Check your model for division by zero or diverging flows, then re-run the simulation."
            )

        # Drop constant columns — they carry no regression signal and cause SVD failures
        dataframe = dataframe.loc[:, dataframe.nunique() > 1]

        if dataframe.shape[1] == 0:
            raise ValueError(
                "All variables are constant in the simulation data. "
                "Ensure your model has dynamic flows, then re-run."
            )

        columns = [column.replace(" ", "_") for column in dataframe.columns.tolist()]
        variables = columns
        x = dataframe.to_numpy(dtype=float)

        sindy = SINDy(
            optimizer=optimizer,
            feature_library=feature_library, 
            differentiation_method=differentiation_method,
            discrete_time=False)
        try:
            sindy.fit(x, t=time_step, feature_names=variables)
        except Exception:
            # Fallback for short/noisy series where smoothed differentiation can fail.
            sindy = SINDy(
                optimizer=optimizer,
                feature_library=feature_library,
                differentiation_method=FiniteDifference(),
                discrete_time=False,
            )
            sindy.fit(x, t=time_step, feature_names=variables)
        
        score = sindy.score(x, t=time_step)

        # We create an empty dictionary to store the equations of each stock (column)
        # to return them later
        equations = {}
        if score < 0.8:
            return {
                "score": float(score),
                "coefficients": sindy.coefficients().tolist(),
                "equations": equations,
            }

        features = [feature.replace(" ", "*").replace("^", "**") for feature in sindy.get_feature_names()]
        stocks = [self.model.stocks[column] for column in columns]

        mapping = {f"x{index}": column_name for index, column_name in enumerate(columns)}

        for index, column in enumerate(columns):
            auxiliary_variables = []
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
                    variable_name = f"{column}_coefficient" 
                else:
                    variable_name = f"{column}_{feature_reformat}_coefficient" 

                auxiliary_variable = self.model.auxiliary_variable(variable_name, None, float(coefficient))
                auxiliary_variables.append(auxiliary_variable)
                                
                if feature == "1":
                    terms.append(auxiliary_variable.name)
                else:
                    terms.append(f"{auxiliary_variable.name} * {_feature}")

            if len(terms) == 0:
                raise ValueError(f"No features > epsilon for target '{column}'")

            expression = " + ".join(terms).replace("+ -", "- ")
            code = compile(ast.parse(expression, mode="eval"), filename="<sindy>", mode="eval")

            # We compile the expression to a lambda function that evaluates the expression with the given arguments
            names = columns + [aux_variable.name for aux_variable in auxiliary_variables]

            # 2. La Lambda une todos los nombres con todos los valores (args)
            operation = lambda *args, code=code, names=names: (
                eval(
                    code,
                    {"__builtins__": {}},
                    dict(zip(names, args)) 
                )
            )
            self.model.flow(
                name=f"{column}_flow",
                stock=self.model.stocks[column],
                operation=operation,
                operands = stocks + auxiliary_variables,
            )

            equations[column] = expression

        return {
            "score": float(score),
            "coefficients": sindy.coefficients().tolist(),
            "equations": equations,
        }


class Model:
    def __init__(self, patterns: Patterns = None):
        self._patterns = patterns if patterns is not None else Patterns(self)
        self.stocks = {}
        self.auxiliary_variables = {}

    def stock(self, name: str, initial_value):
        stock = Stock(name, initial_value, flows=[])
        self.stocks[name] = stock
        return stock

    def auxiliary_variable(self, name: str, operation: callable = None, operands=None):
        auxiliary_variable = AuxiliaryVariable(name, operation=operation, operands=operands)
        self.auxiliary_variables[name] = auxiliary_variable
        return auxiliary_variable

    def flow(self, name: str, stock: Stock, operation: callable, operands=None):
        flow = Flow(name, operation=operation, operands=operands)

        if flow not in stock.flows:
            stock.flows.append(flow)

        return flow

    def patterns(self, data):
        self._patterns.fit_sindy(data)

    def build(self):
        return State(stocks=list(self.stocks.values()), 
                     auxiliary_variables=list(self.auxiliary_variables.values()))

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