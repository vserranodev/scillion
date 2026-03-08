from __future__ import annotations
import numpy as np
import matplotlib.pyplot as plt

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
                else AuxiliaryVariable(name=f"{self.name}_operand_{index}", operands=[operand], operation=None)
                for index, operand in enumerate(self.operands)
            ]
            
            self.update()

    def update(self, operands=None, attach_graph=False):

        if self.operation is None:
            return

        if operands is not None:
            updated_operands = operands if isinstance(operands, (list, tuple)) else [operands]
            self.operands = [
                operand if isinstance(operand, AuxiliaryVariable) or (
                    hasattr(operand, "value") and not isinstance(operand, Element)
                )
                else AuxiliaryVariable(name=f"{self.name}_operand_{index}", operands=[operand], operation=None)
                for index, operand in enumerate(updated_operands)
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
    def __init__(self, stocks, auxiliary_variables):
        self.stocks = stocks if isinstance(stocks, list) else [stocks]
        self.auxiliary_variables = self._topological_order(
            auxiliary_variables if isinstance(auxiliary_variables, list) else [auxiliary_variables]
        )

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

    def simulate(self, steps, dt=1.0, attach_graph=False):
        history = {stock.name: [display_value(stock.value.value)] for stock in self.stocks}
        for aux_variable in self.auxiliary_variables:
            if "_operand_" not in aux_variable.name:
                history[aux_variable.name] = [display_value(aux_variable.value.value)]

        for _ in range(steps):
            self.step(dt, attach_graph=attach_graph)

            for stock in self.stocks:
                history[stock.name].append(display_value(stock.value.value))
            for aux_variable in self.auxiliary_variables:
                history[aux_variable.name].append(display_value(aux_variable.value.value))
        
        return history

    def optimize(self, steps, target_stock, parameters, mode, learning_rate=0.01, epochs=20):

        direction = 1.0 if mode=="maximize" else -1.0
        for epoch in range(epochs):
            for stock in self.stocks:
                stock.reset()

            self.simulate(steps=steps, attach_graph=True)

            target_stock.value.backprop()

            for parameter in parameters:
                #iadd MUST BE USED ONLY FOR OPTIMIZATION, NOT FOR EQUATIONS
                parameter.value += direction * learning_rate * parameter.gradient

            print(f"Epoch {epoch}: {target_stock.name} = {display_value(target_stock.value.value)}")


def display_value(value):
    if value is None:
        return 0.0
    array = np.asarray(value, dtype=np.float64)
    if array.size == 1:
        return float(array.reshape(-1)[0])
    return array.tolist()


class Model:
    def __init__(self):
        self.stocks = {}
        self.auxiliary_variables = {}

    def stock(self, name: str, initial_value):
        stock = Stock(name, initial_value, flows=[])
        self.stocks[name] = stock
        return stock

    def auxiliary_variable(self, name: str, operation: callable = None, *operands):
        auxiliary_variable = AuxiliaryVariable(name, operation=operation, operands=list(operands))
        self.auxiliary_variables[name] = auxiliary_variable
        return auxiliary_variable

    def flow(self, name: str, operation: callable, *operands):
        flow = Flow(name, operation=operation, operands=list(operands))
        self.auxiliary_variables[name] = flow
        return flow

    def connect(self, flow: Flow, stock: Stock):
        if flow not in stock.flows:
            stock.flows.append(flow)

    def build(self):
        return State(stocks=list(self.stocks.values()), 
                     auxiliary_variables=list(self.auxiliary_variables.values()))

    def plot(self, history, title="Model simulation"):
        plt.figure(figsize=(10, 6))
        for name, values in history.items():
            arr = np.asarray(values)

            if arr.ndim == 1:
                plt.plot(arr, label=name)

            elif arr.ndim == 2:
                for i in range(arr.shape[1]):
                    plt.plot(arr[:, i], label=f"{name}_{i}")
        
        plt.title(title)
        plt.xlabel("Steps")
        plt.ylabel("Value")
        plt.legend()
        plt.grid(True, alpha=0.3)
        plt.show()

