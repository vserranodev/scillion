from fastapi import FastAPI
from ..backend.engine import * 
from fastapi import Request

app = FastAPI(title="DotVector")

@app.get("/health")
def health():
    status = {
        "status": "ok",
        "service":"dotvector-api",
        "version":"0.0.01"
    }

    return status

@app.post("/api/v1/simulate")
def simulate():
    State.step()
    State.optimize()
    return State
