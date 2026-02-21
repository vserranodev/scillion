from uuid import uuid4
from datetime import datetime


class Variable:
    """In system dynamics, this is an AUXILIARY VARIABLE"""
    def __init__(self, name: str, operation: callable, operands):
        self.name = name
        self.operation = operation
        if not isinstance(operands, (list, tuple)):
            operands = [operands]
        self.value = self.operation(*operands)

    def update(self, operands):
        if not isinstance(operands, (list, tuple)):
            operands = [operands]
        self.value = self.operation(*operands)

class Flow:
    """In system dynamics, this is a FLOW, which is constituted by auxiliary variables
     that interact with each other in a certain way"""
    def __init__(self, operands: list[Variable], operation: callable):
        self.operands = operands
        self.operation = operation

class Dimension:
    """In system dynamics, this is a STOCK"""
    def __init__(self, name, flows: list, value : float = 0.0, created_at: datetime = datetime.now()):
        self.id = uuid4()
        self.name = name
        self.value = value
        self.created_at = created_at
        self.flows = flows if flows else []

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

class Action:
    def __init__(self, state: State, dimensions_impact: list[tuple[Dimension, float]]):
        self.state = state
        self.dimensions_impact = dimensions_impact

    def __call__(self):
        for dimension, impact in self.dimensions_impact:
            if dimension.is_primary == True:
                dimension.value += impact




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