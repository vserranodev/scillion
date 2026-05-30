from datetime import datetime
from pydantic import BaseModel, ConfigDict, EmailStr, Field
from fastapi_users.schemas import BaseUser, BaseUserCreate, BaseUserUpdate


class UserRead(BaseUser[int]):
    name: str | None
    company: str | None
    created_at: datetime
    email: EmailStr
    
    model_config = ConfigDict(from_attributes=True)

class UserCreate(BaseUserCreate):
    name: str | None = None
    company: str | None = None
    email: EmailStr
    registration_password: str | None = None

    def create_update_dict(self):
        result = super().create_update_dict()
        result.pop("registration_password", None)
        return result

class UserUpdate(BaseUserUpdate):
    name: str | None = None
    company: str | None = None
    email: EmailStr | None = None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class LoginTokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class UserSettings(BaseModel):
    custom_instructions: str = Field(default="", max_length=2000)
    preferred_domain: str = Field(default="", max_length=100)
    agent_autonomy_level: str = Field(default="supervised")