from __future__ import annotations
from uuid import uuid4
from datetime import datetime
from enum import Enum
import math

class Element:
    def __init__(self, data, operands: tuple = (), operation: str = None, label=""):
        self.data = data
        self.operands = tuple(operands)
        self.operation = operation
        self.gradient = 0.0
        self.backpropagation = lambda: None
        self.label = label

    def __add__(self, other):
        other = other if isinstance(other, Element) else Element(other)
        output = Element(
            self.data + other.data, 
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
            self.data * other.data,
            operands=(self, other),
            operation="*",
            label=f"{self.label} * {other.label}"
        )

        def backward():
            self.gradient += other.data * output.gradient
            other.gradient += self.data * output.gradient

        output.backpropagation = backward
        return output

    def __rmul__(self, other):
        return self * other

    def __sub__(self, other):
        other = other if isinstance(other, Element) else Element(other)
        output = Element(
            self.data - other.data,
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
            self.data / other.data,
            operands=(self, other),
            operation="/",
            label=f"{self.label} / {other.label}"
        )

        def backward():
            self.gradient += 1/other.data * output.gradient
            other.gradient += (-self.data/(other.data**2)) * output.gradient

        output.backpropagation = backward
        return output

    def __pow__(self, other):
        other = other if isinstance(other, Element) else Element(other)
        output = Element(
            self.data**other.data,
            operands=(self, other),
            operation="**",
            label=f"{self.label} ** {other.label}"
        )
        def backward():
            self.gradient += other.data * self.data**(other.data-1) * output.gradient
            if self.data > 0:
                other.gradient += output.data * math.log(self.data) * output.gradient

        output.backpropagation = backward
        return output

    def tanh(self):
        function = math.tanh(self.data)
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
        result = f"Label: {self.label}, Value: {self.data}"
        if self.operands:
            result += f", Operands: {self.operands}"
        if self.operation is not None:
            result += f", Operation: {self.operation}"
        return result

class Variable:
    """In system dynamics, this is an AUXILIARY VARIABLE"""
    def __init__(self, name: str, operation: callable, operands):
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
    def data(self):
        return self.value.data

    @property
    def gradient(self):
        return self.value.gradient

class Operation():
    def __init__(self, operands: list[Variable.value]):
        self.operands: operands
        pass

class Dimension:
    """In system dynamics, this is a STOCK"""
    def __init__(self, name, value: float = 0.0):
        self.id = uuid4()
        self.name = name
        self.value = value
        self.flows = list[Flow]

class Flow:
    """In system dynamics, this is a FLOW, which is constituted by auxiliary variables
     that interact with each other in a certain way"""
    def __init__(self, dimensions: list[Dimension], operation: callable, operands: list):
        self.operands = operands
        self.operation = operation

class State:
    def __init__(
        self, 
        dimensions: list[Dimension], 
        #relations: list[Relation] = None, 
        ):
        self.id = uuid4()
        self.dimensions = dimensions
        #self.relations = relations if relations else []

    def step(self):
        pass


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