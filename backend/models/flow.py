from sqlalchemy import Column, Integer, String, DateTime, ForeignKey, CheckConstraint
from sqlalchemy.orm import relationship
from backend.database import Base
from sqlalchemy.sql import func

class Flow(Base):

    __tablename__ = "flows"

    id = Column(Integer, primary_key=True)
    name = Column(String(120), nullable=False)
    description = Column(String(255), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    state_id = Column(Integer, ForeignKey("states.id"), nullable=False)
    stock_id = Column(Integer, ForeignKey("stocks.id"), nullable=True)
    operation = Column(String(255), nullable=False)

    # Relationships
    stock = relationship("Stock", back_populates="flows")
    state = relationship("State", back_populates="flows")
    operands = relationship("FlowOperand", back_populates="flow", cascade="all, delete-orphan")
    targets = relationship("FlowTarget", back_populates="flow", cascade="all, delete-orphan")

    @property
    def stock_ids(self):
        return [t.stock_id for t in self.targets]

    def __repr__(self):
        return f"<Flow(id={self.id}, name='{self.name}', description='{self.description}', created_at='{self.created_at}')>"


class FlowOperand(Base):

    __tablename__ = "flow_operands"
    __table_args__ = (
        CheckConstraint(
            "(operand_auxiliary_variable_id IS NOT NULL AND operand_stock_id IS NULL) OR "
            "(operand_auxiliary_variable_id IS NULL AND operand_stock_id IS NOT NULL)",
            name="ck_flow_operand_exactly_one_operand",
        ),
    )

    id = Column(Integer, primary_key=True)
    flow_id = Column(Integer, ForeignKey("flows.id"), nullable=False)
    operand_auxiliary_variable_id = Column(Integer, ForeignKey("auxiliary_variables.id"), nullable=True)
    operand_stock_id = Column(Integer, ForeignKey("stocks.id"), nullable=True)
    position = Column(Integer, nullable=False)

    # Relationships
    flow = relationship("Flow", back_populates="operands")
    operand_auxiliary_variable = relationship("AuxiliaryVariable", back_populates="flow_links")
    operand_stock = relationship("Stock", back_populates="flow_links")

    def __repr__(self):
         return f"<AuxiliaryVariableFlowRelationship(flow_id={self.flow_id}, variable_id={self.operand_auxiliary_variable_id})>"


class FlowTarget(Base):

    __tablename__ = "flow_targets"

    id = Column(Integer, primary_key=True)
    flow_id = Column(Integer, ForeignKey("flows.id"), nullable=False)
    stock_id = Column(Integer, ForeignKey("stocks.id"), nullable=False)

    # Relationships
    flow = relationship("Flow", back_populates="targets")
    stock = relationship("Stock")

    def __repr__(self):
        return f"<FlowTarget(flow_id={self.flow_id}, stock_id={self.stock_id})>"
