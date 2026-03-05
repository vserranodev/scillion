from __future__ import annotations
import numpy as np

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

    def tanh(self):
        function = np.tanh(self.value)
        output = Element(function, operands=(self, ), label="tanh")

        def backward():
            grad_self = (1 - function**2) * output.gradient
            self.gradient += Element.shape_gradient(grad_self, self.value.shape)

        output.backpropagation = backward
        return output

    def backprop(self):
        graph = []
        visited = set()

        def computational_graph(node):
            if node not in visited:
                visited.add(node)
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
    def __init__(self, name: str, operands, operation: callable=None):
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

    def update(self, operands=None):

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
        self.value = value if isinstance(value, Element) else Element(value, label=self.name)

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

    def integrate(self, dt= 1.0):
        if not self.flows: 
            return 
        self.value = self.value + sum(flow.value * dt for flow in self.flows)

    def reset(self):
        """This function resets the Stock value to its 
        initial value to prepare it for a new simulation"""
        self.value = self.initial_value

class State:
    def __init__(self, stocks, auxiliary_variables):
        self.stocks = stocks if isinstance(stocks, list) else [stocks]
        self.auxiliary_variables = auxiliary_variables if isinstance(auxiliary_variables, list) else [auxiliary_variables]

    @property
    def flows(self):
        return [flow for stock in self.stocks for flow in stock.flows]

    def step(self, dt=1.0):
        for aux_variable in self.auxiliary_variables:
            aux_variable.update()
        
        for stock in self.stocks:
            for flow in stock.flows:
                flow.update()

        for stock in self.stocks:
            stock.integrate(dt)

    def simulate(self, steps, dt=1.0):
        for _ in range(steps):
            self.step(dt)

    def optimize(self, steps, target_stock, parameters, mode, learning_rate=0.01, epochs=20):

        direction = 1.0 if mode=="maximize" else -1.0
        for epoch in range(epochs):
            for stock in self.stocks:
                stock.reset()

            self.simulate(steps=steps)

            target_stock.value.backprop()

            for parameter in parameters:
                #iadd MUST BE USED ONLY FOR OPTIMIZATION, NOT FOR EQUATIONS
                parameter.value += direction * learning_rate * parameter.gradient

            print(f"Epoch {epoch}: {target_stock.name} = {display_scalar(target_stock.value.value):.2f}")


def display_scalar(value):
    if value is None:
        return 0.0
    array = np.asarray(value, dtype=np.float64)
    if array.size == 1:
        return float(array.reshape(-1)[0])
    return float(array.mean())

