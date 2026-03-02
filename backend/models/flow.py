from sqlalchemy import Column, Integer, String, ForeignKey, DateTime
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
    stock_id = Column(Integer, ForeignKey("stocks.id"), nullable=False)
    operation = Column(String(255), nullable=False)

    # Relationships
    stock = relationship("Stock", back_populates="flows")
    state = relationship("State", back_populates="flows")
    operands = relationship("FlowOperand", back_populates="flow", cascade="all, delete-orphan")
    

    def __repr__(self):
        return f"<Flow(id={self.id}, name='{self.name}', description='{self.description}', created_at='{self.created_at}')>"
