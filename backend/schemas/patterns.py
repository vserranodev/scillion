from pydantic import BaseModel, Field
from typing import Any, Dict, List, Literal, Optional


class PatternsRequest(BaseModel):
    state_id: Optional[int] = Field(
        default=None,
        description="Existing state to add to. If omitted, a new state is created.",
    )
    state_name: Optional[str] = Field(
        default=None,
        max_length=120,
        description="Name for the new state (used only when state_id is not provided).",
    )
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
    roles: Optional[Dict[str, Literal["stateful", "stateless"]]] = Field(
        default=None,
        description=(
            "Per-column role assigned by user after analysis. "
            "'stateful' → parameter with kind=stateful created + rate parameter from SINDy equation; "
            "'stateless' → parameter with kind=stateless created (fixed input, no integration). "
            "Time column is auto-detected and excluded before SINDy."
        ),
    )


class PatternsResponse(BaseModel):
    score: float
    equations: Dict[str, str]
    coefficients: List[List[float]]
    applied: bool = False
    below_threshold: bool = False
    created_parameters: List[str] = []
    state_id: Optional[int] = None
    agent_suggestion: Dict[str, Any] | None = None
