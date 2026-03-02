from sqlalchemy import Column, Integer, String, DateTime, Float, ForeignKey, CheckConstraint
from sqlalchemy.sql import func
from sqlalchemy.orm import relationship
from backend.database import Base

class AuxiliaryVariable(Base):

    __tablename__ = "auxiliary_variables"

    id = Column(Integer, primary_key=True)
    state_id = Column(Integer, ForeignKey("states.id"), nullable=False)
    name = Column(String(120), nullable=False)
    description = Column(String(255), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    value = Column(Float, nullable=False, default=0.0)

    # Relationships
    state = relationship("State", back_populates="auxiliary_variables")
    flow_links = relationship("FlowOperand", back_populates="auxiliary_variable", cascade="all, delete-orphan")

    def __repr__(self):
        return f"<Variable(id={self.id}, name='{self.name}', description='{self.description}')>"

class FlowOperand(Base):

    __tablename__ = "flow_operands"
    __table_args__ = (
        CheckConstraint(
            "(auxiliary_variable_id IS NOT NULL AND stock_id IS NULL) OR "
            "(auxiliary_variable_id IS NULL AND stock_id IS NOT NULL)",
            name="ck_flow_operand_exactly_one_source",
        ),
    )

    id = Column(Integer, primary_key=True)
    flow_id = Column(Integer, ForeignKey("flows.id"), nullable=False)
    auxiliary_variable_id = Column(Integer, ForeignKey("auxiliary_variables.id"), nullable=True)
    stock_id = Column(Integer, ForeignKey("stocks.id"), nullable=True)
    position = Column(Integer, nullable=False)

    # Relationships
    flow = relationship("Flow", back_populates="operands")
    auxiliary_variable = relationship("AuxiliaryVariable", back_populates="flow_links")
    stock = relationship("Stock", back_populates="flow_links")

    def __repr__(self):
         return f"<AuxiliaryVariableFlowRelationship(flow_id={self.flow_id}, variable_id={self.auxiliary_variable_id})>"


