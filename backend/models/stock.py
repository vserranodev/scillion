from sqlalchemy import Column, Integer, String, DateTime, Float, ForeignKey, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import relationship
from backend.database import Base
from sqlalchemy.sql import func


class Stock(Base):

    __tablename__ = "stocks"

    id = Column(Integer, primary_key=True)
    state_id = Column(Integer, ForeignKey("states.id"), nullable=False)
    name = Column(String(120), nullable=False)
    description = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    initial_value = Column(Float, nullable=False, default=0.0)
    deviation = Column(Float, nullable=False, default=0.0, server_default="0.0")
    initial_values = Column(JSONB, nullable=True)
    data_source = Column(JSONB, nullable=True)

    # Relationships
    state = relationship("State", back_populates="stocks")
    flows = relationship("Flow", back_populates="stock", cascade="all, delete-orphan")
    flow_links = relationship("FlowOperand", back_populates="operand_stock", cascade="all, delete-orphan")
    operand_links = relationship(
        "AuxiliaryVariableOperand",
        back_populates="operand_stock",
        cascade="all, delete-orphan",
    )
    optimizations = relationship("Optimization", back_populates="target_stock", cascade="all, delete-orphan")

    def __repr__(self):
        return f"<Stock(id={self.id}, name='{self.name}', description='{self.description}', created_at='{self.created_at}')>"

