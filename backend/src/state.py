from __future__ import annotations
from uuid import uuid4
from datetime import datetime
from enum import Enum
import math

class Element:
    def __init__(self, value, operands: tuple = (), operation: str = None, label=""):
        self.value = value
        self.operands = tuple(operands)
        self.operation = operation
        self.gradient = 0.0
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
            self.gradient += 1.0 * output.gradient
            other.gradient += 1.0 * output.gradient

        output.backpropagation = backward
        return output

    def __radd__(self, other):
        return self + other

    def __mul__(self, other):
        other = other if isinstance(other, Element) else Element(other)
        output = Element(
            self.value * other.value,
            operands=(self, other),
            operation="*",
            label=f"{self.label} * {other.label}"
        )

        def backward():
            self.gradient += other.value * output.gradient
            other.gradient += self.value * output.gradient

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
            self.gradient += 1.0 * output.gradient
            other.gradient += -1.0 * output.gradient

        output.backpropagation = backward
        return output

    def __rsub__(self, other):
        return Element(other) - self

    def __truediv__(self, other):
        other = other if isinstance(other, Element) else Element(other)
        output = Element(
            self.value / other.value,
            operands=(self, other),
            operation="/",
            label=f"{self.label} / {other.label}"
        )

        def backward():
            self.gradient += 1/other.value * output.gradient
            other.gradient += (-self.value/(other.value**2)) * output.gradient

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
            self.gradient += other.value * self.value**(other.value-1) * output.gradient
            if self.value > 0:
                other.gradient += output.value * math.log(self.value) * output.gradient

        output.backpropagation = backward
        return output

    def tanh(self):
        function = math.tanh(self.value)
        output = Element(function, operands=(self, ), label="tanh")

        def backward():
            self.gradient += (1-function**2) * output.gradient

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
            node.gradient = 0.0

        self.gradient = 1.0
        
        for node in reversed(graph):
            node.backpropagation()

    def __repr__(self):
        result = f"Label: {self.label}, Value: {self.value}"
        if self.operands:
            result += f", Operands: {self.operands}"
        if self.operation is not None:
            result += f", Operation: {self.operation}"
        return result

class Variable:
    """In system dynamics, this is an AUXILIARY VARIABLE"""
    def __init__(self, name: str, operands, operation: callable):
        self.id = uuid4()
        self.name = name
        self.operation = operation
        self.operands = operands if isinstance(operands, (list,tuple)) else [operands]

        if operation is None:
            value = operands[0] if operands and len(operands) > 0 else operands
            self.value = value if isinstance(value, Element) else Element(value, label=name)
            return 

        self.update()

    def update(self, operands=None):

        if self.operation is None:
            return

        if operands is not None:
            self.operands = operands if isinstance(operands, (list, tuple)) else [operands]

        values = [operand.value if hasattr(operand, "value") else operand for operand in self.operands]

        value = self.operation(*values)
        self.value = value if isinstance(value, Element) else Element(value, label=self.name)

    @property
    def gradient(self):
        return self.value.gradient


class Flow(Variable):
    """Specific type of variable that represents a rate of change that affects the value of the Dimension class"""
    #We call the initialization method of the Variable class to access the Flows attributes
    def __init__(self, name: str, operation: callable, operands, target: Dimension):
        super().__init__(name=name, operation=operation, operands=operands)
        self.target: Dimension = target


class Dimension:
    """In system dynamics, this is a STOCK"""
    def __init__(self, name, flows, value):
        self.name = name
        self.value = value if isinstance(value, Element) else Element(value, label=name)
        self.flows = flows if isinstance(flows, list) else ([flows] if flows else [])

    def integrate(self, dt= 1.0):
        if not self.flows: 
            return 
        self.value = self.value + sum(flow.value * dt for flow in self.flows)


class State:
    def __init__(self, dimensions, variables):
        self.dimensions = dimensions if isinstance(dimensions, list) else [dimensions]
        self.variables = variables if isinstance(variables, list) else [variables]

    def step(self, dt=1.0):
        for variable in self.variables:
            variable.update()
        for dimension in self.dimensions:
            dimension.integrate(dt)
        


if __name__ == "__main__":
    def hours_of_sleep(x):
        return x

    sleep = Variable("Sleep", hours_of_sleep, 10)

    def hours_study(x):
        return x
    
    study = Variable("Study", hours_study, 4)

    def grade(x, y):
        return x * y

    grade = Variable("Grade", grade, hours_of_sleep(sleep.value), hours_study(study.value))

    print(grade.value)