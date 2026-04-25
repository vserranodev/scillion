from sqlalchemy import Column, String, DateTime, Integer
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.sql import func
from sqlalchemy.orm import relationship
from fastapi_users.db import SQLAlchemyBaseUserTable
from backend.database import Base

class User(SQLAlchemyBaseUserTable[int], Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True)
    name = Column(String(255), nullable=True)
    company = Column(String(255), nullable=True)
    settings = Column(JSONB, nullable=True, server_default='{}')
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    states = relationship("State", back_populates="user", cascade="all, delete-orphan")