from datetime import datetime
from pydantic import BaseModel, ConfigDict, EmailStr, Field
from fastapi_users.schemas import BaseUser, BaseUserCreate, BaseUserUpdate


class UserRead(BaseUser[int]):
    name: str | None
    organization: str | None
    account_type: bool           # True = organization, False = personal
    created_at: datetime
    email: EmailStr

    model_config = ConfigDict(from_attributes=True)

class UserCreate(BaseUserCreate):
    name: str | None = None
    organization: str | None = None
    account_type: bool = True    # True = organization, False = personal
    email: EmailStr
    registration_password: str | None = None

    def create_update_dict(self):
        result = super().create_update_dict()
        result.pop("registration_password", None)
        return result

class UserUpdate(BaseUserUpdate):
    name: str | None = None
    organization: str | None = None
    is_organization: bool | None = None
    email: EmailStr | None = None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class LoginTokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class UserSettings(BaseModel):
    custom_instructions: str = Field(default="", max_length=8000)
    preferred_domain: str = Field(default="", max_length=100)
    agent_autonomy_level: str = Field(default="supervised")
    agent_memory: str = Field(default="", max_length=8000)
    
    block_action_execution: bool = Field(default=False)
    sdg: bool = Field(default=False)  # internal flag (set at register) — not shown in the settings UI