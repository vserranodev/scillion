from pydantic import BaseModel, Field
from typing import Any, Dict, List, Optional


class PatternsRequest(BaseModel):
    state_id: int = Field(..., description="ID del state donde se ejecuta el descubrimiento")
    data: List[Dict[str, Any]] = Field(..., description="Filas del DataFrame (columnas numéricas serán usadas)")
    epsilon: Optional[float] = Field(default=1e-2, gt=0)
    degree: Optional[int] = Field(default=3, ge=1, le=6)
    threshold: Optional[float] = Field(default=1e-1, ge=0)
    max_iter: Optional[int] = Field(default=20, ge=1)
    time_step: Optional[float] = Field(default=1.0, gt=0)
    r2_pass: Optional[float] = Field(default=0.8, ge=0.0, le=1.0)
    apply_if_pass: Optional[bool] = True
    equations_override: Optional[Dict[str, str]] = None
    with_agent: Optional[bool] = False
    agent_session_id: Optional[str] = None


class PatternsResponse(BaseModel):
    score: float
    equations: Dict[str, str]
    coefficients: List[List[float]]
    applied: bool = False
    created_flows: List[str] = []
    agent_suggestion: Dict[str, Any] | None = None