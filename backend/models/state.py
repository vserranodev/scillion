from sqlalchemy import Column, Integer, String, DateTime, ForeignKey, Float
from sqlalchemy.orm import relationship
from backend.database import Base
from sqlalchemy.sql import func

class State(Base):

    __tablename__ = "states"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    name = Column(String(120), nullable=False)
    description = Column(String(255), nullable=True)
    dimensionality = Column(Integer, nullable=False, default=1, server_default="1")
    randomness = Column(Float, nullable=False, default=0.0, server_default="0.0")
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    user = relationship("User", back_populates="states")
    auxiliary_variables = relationship("AuxiliaryVariable", back_populates="state", cascade="all, delete-orphan")
    flows = relationship("Flow", back_populates="state", cascade="all, delete-orphan")
    stocks = relationship("Stock", back_populates="state", cascade="all, delete-orphan")
    simulations = relationship("Simulation", back_populates="state", cascade="all, delete-orphan")
    optimizations = relationship("Optimization", back_populates="state", cascade="all, delete-orphan")

    def __repr__(self):
        return f"<State(id={self.id}, name='{self.name}', description='{self.description}', created_at='{self.created_at}')>"
    
