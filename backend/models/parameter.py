from sqlalchemy import Column, Integer, String, DateTime, ForeignKey, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import relationship
from backend.database import Base
from sqlalchemy.sql import func


class Parameter(Base):

    __tablename__ = "parameters"

    id          = Column(Integer, primary_key=True)
    state_id    = Column(Integer, ForeignKey("states.id", ondelete="CASCADE"), nullable=False)
    name        = Column(String(120), nullable=False)
    description = Column(Text, nullable=True)
    kind        = Column(String(20), nullable=False)   # 'stateful' | 'stateless'
    value       = Column(JSONB, nullable=False, server_default="0")
    deviation   = Column(JSONB, nullable=True)
    operation   = Column(String(500), nullable=True)
    data_source = Column(JSONB, nullable=True)
    unit        = Column(String(20), nullable=True)   # display unit tag: currency | percent | bps | count | ratio
    created_at  = Column(DateTime(timezone=True), server_default=func.now())

    state              = relationship("State", back_populates="parameters")
    optimizations      = relationship("Optimization", back_populates="target_parameter")
    optimization_links = relationship("OptimizationParameter", back_populates="optimization_parameter")
