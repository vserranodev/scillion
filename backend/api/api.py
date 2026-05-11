import logging
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from api.routers.agent import router as agent_router
from api.routers.calibration import router as calibration_router
from api.routers.auxiliary_variable import router as auxiliary_variable_router
from api.routers.blueprints import router as blueprints_router
from api.routers.commands import router as commands_router
from api.routers.flow import router as flow_router
from api.routers.simulation import router as simulation_router
from api.routers.patterns import router as patterns_router
from api.routers.playground import router as playground_router
from api.routers.testing import router as testing_router
from api.routers.state import router as state_router
from api.routers.stock import router as stock_router
from api.routers.user import router as user_router
from services.deck.deck import router as deck_router
from api.routers.user import rename_user_routes
from backend.config import middleware

logger = logging.getLogger("uvicorn.error")

app = FastAPI(title="Scillion")
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    logger.error(f"Validation error on {request.method} {request.url.path}: {exc.errors()}")
    return JSONResponse(
        status_code=400,
        content={"detail": exc.errors()},
    )

app.add_middleware(
    middleware["CORSMiddleware"],
    allow_origins=middleware["allow_origins"],
    allow_credentials=middleware["allow_credentials"],
    allow_methods=middleware["allow_methods"],
    allow_headers=middleware["allow_headers"],
)

app.include_router(user_router, prefix="/api/v1")
app.include_router(agent_router, prefix="/api/v1")
app.include_router(blueprints_router, prefix="/api/v1")
app.include_router(commands_router, prefix="/api/v1")
app.include_router(state_router, prefix="/api/v1")
app.include_router(stock_router, prefix="/api/v1")
app.include_router(auxiliary_variable_router, prefix="/api/v1")
app.include_router(flow_router, prefix="/api/v1")
app.include_router(simulation_router, prefix="/api/v1")
app.include_router(patterns_router, prefix="/api/v1")
app.include_router(playground_router, prefix="/api/v1")
app.include_router(testing_router, prefix="/api/v1")
app.include_router(calibration_router, prefix="/api/v1")
app.include_router(deck_router, prefix="/api/v1")
rename_user_routes(app, api_prefix="/api/v1")
