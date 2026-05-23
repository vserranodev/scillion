from sqlalchemy import Column, Integer, String, DateTime, Float, ForeignKey, CheckConstraint, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.sql import func
from sqlalchemy.orm import relationship
from backend.database import Base

class AuxiliaryVariable(Base):

    __tablename__ = "auxiliary_variables"

    id = Column(Integer, primary_key=True)
    state_id = Column(Integer, ForeignKey("states.id"), nullable=False)
    name = Column(String(120), nullable=False)
    description = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    value = Column(Float, nullable=False, default=0.0)
    deviation = Column(Float, nullable=False, default=0.0, server_default="0.0")
    values = Column(JSONB, nullable=True)
    operation = Column(String(500), nullable=True)
    data_source = Column(JSONB, nullable=True)

    # Relationships
    state = relationship("State", back_populates="auxiliary_variables")
    flow_links = relationship(
        "FlowOperand",
        back_populates="operand_auxiliary_variable",
        cascade="all, delete-orphan",
    )
    output_operand_links = relationship(
        "AuxiliaryVariableOperand",
        foreign_keys="AuxiliaryVariableOperand.auxiliary_variable_id",
        back_populates="output_auxiliary_variable",
        cascade="all, delete-orphan",
    )
    operand_links = relationship(
        "AuxiliaryVariableOperand",
        foreign_keys="AuxiliaryVariableOperand.operand_auxiliary_variable_id",
        back_populates="operand_auxiliary_variable",
        cascade="all, delete-orphan",
    )
    optimization_links = relationship(
        "OptimizationParameter",
        foreign_keys="OptimizationParameter.optimization_parameter_id",
        back_populates="optimization_parameter",
        cascade="all, delete-orphan",
    )

    def __repr__(self):
        return f"<Variable(id={self.id}, name='{self.name}', description='{self.description}')>"


class AuxiliaryVariableOperand(Base):

    __tablename__ = "auxiliary_variable_operands"
    __table_args__ = (
        CheckConstraint(
            "(operand_auxiliary_variable_id IS NOT NULL AND operand_stock_id IS NULL) OR "
            "(operand_auxiliary_variable_id IS NULL AND operand_stock_id IS NOT NULL)",
            name="ck_auxiliary_operand_exactly_one_operand",
        ),
    )

    id = Column(Integer, primary_key=True)
    auxiliary_variable_id = Column(Integer, ForeignKey("auxiliary_variables.id"), nullable=False)
    operand_auxiliary_variable_id = Column(Integer, ForeignKey("auxiliary_variables.id"), nullable=True)
    operand_stock_id = Column(Integer, ForeignKey("stocks.id"), nullable=True)
    position = Column(Integer, nullable=False)

    # Relationships

    operand_auxiliary_variable = relationship(
        "AuxiliaryVariable",
        foreign_keys=[operand_auxiliary_variable_id],
        back_populates="operand_links",
    )
    operand_stock = relationship("Stock", back_populates="operand_links")
    output_auxiliary_variable = relationship(
        "AuxiliaryVariable",
        foreign_keys=[auxiliary_variable_id],
        back_populates="output_operand_links",
    )