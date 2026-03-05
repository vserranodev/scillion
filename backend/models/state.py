from sqlalchemy import Column, Integer, String, DateTime
from sqlalchemy.orm import relationship
from backend.backend.database import Base
from sqlalchemy.sql import func

class State(Base):

    __tablename__ = "states"

    id = Column(Integer, primary_key=True)
    name = Column(String(120), nullable=False)
    description = Column(String(255), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    auxiliary_variables = relationship("AuxiliaryVariable", back_populates="state")
    flows = relationship("Flow", back_populates="state")
    stocks = relationship("Stock", back_populates="state")
    simulations = relationship("Simulation", back_populates="state")
    optimizations = relationship("Optimization", back_populates="state")

    def __repr__(self):
        return f"<State(id={self.id}, name='{self.name}', description='{self.description}', created_at='{self.created_at}')>"
    
