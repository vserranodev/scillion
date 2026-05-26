import asyncio
import math

import httpx
from jsonpath_ng import parse as jsonpath_parse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from models.auxiliary_variable import AuxiliaryVariable
from models.crud.state import get_state
from models.stock import Stock
from schemas.state import DataSourceTestRequest, DataSourceTestResult, ExternalLoadRequest
from services.cryptography.crypto import decrypt_token


async def test_data_source(request: DataSourceTestRequest) -> DataSourceTestResult:
    url = request.url.strip()
    api_key_param = request.api_key_param or "api_key"
    headers: dict[str, str] = {}
    if request.token:
        headers["Authorization"] = f"Bearer {request.token}"
    if request.api_key:
        sep = "&" if "?" in url else "?"
        url = f"{url}{sep}{api_key_param}={request.api_key}"
    try:
        async with httpx.AsyncClient(timeout=10, follow_redirects=True) as client:
            response = await client.get(url, headers=headers)
        content_type = response.headers.get("content-type", "")
        raw_body = response.text[:4096]
        parsed_json: dict | list | None = None
        try:
            parsed_json = response.json()
        except Exception:
            pass
        extracted_value: float | None = None
        extraction_error: str | None = None
        if request.json_path:
            if parsed_json is None:
                extraction_error = "Response is not valid JSON"
            else:
                normalized = request.json_path if request.json_path.startswith("$") else f"$.{request.json_path}"
                try:
                    matches = jsonpath_parse(normalized).find(parsed_json)
                    if not matches:
                        extraction_error = f"Path '{normalized}' matched nothing"
                    else:
                        extracted_value = float(matches[0].value)
                except Exception as exc:
                    extraction_error = str(exc)
        elif parsed_json is None:
            try:
                extracted_value = float(raw_body.strip())
            except ValueError:
                extraction_error = "Response is not a plain float and no JSON path was given"
        return DataSourceTestResult(
            status_code=response.status_code,
            content_type=content_type,
            raw_body=raw_body,
            parsed_json=parsed_json,
            extracted_value=extracted_value,
            extraction_error=extraction_error,
        )
    except httpx.TimeoutException:
        return DataSourceTestResult(status_code=0, content_type="", raw_body="", extraction_error="Request timed out after 10 s")
    except Exception as exc:
        return DataSourceTestResult(status_code=0, content_type="", raw_body="", extraction_error=str(exc))


async def fetch_data_sources(obj, kind: str, cfg: dict, flat_dimensionality: int) -> ExternalLoadRequest:
    url = cfg.get("url", "")
    json_path = cfg.get("json_path")
    raw_token = cfg.get("token")
    raw_api_key = cfg.get("api_key")
    api_key_param = cfg.get("api_key_param") or "api_key"
    dimension_index = cfg.get("dimension_index")
    token = decrypt_token(raw_token) if raw_token else None
    api_key = decrypt_token(raw_api_key) if raw_api_key else None
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    if api_key:
        sep = "&" if "?" in url else "?"
        url = f"{url}{sep}{api_key_param}={api_key}"
    try:
        async with httpx.AsyncClient(timeout=10, follow_redirects=True) as client:
            response = await client.get(url, headers=headers)
            response.raise_for_status()
        if json_path:
            normalized_json_path = json_path if json_path.startswith("$") else f"$.{json_path}"
            matches = jsonpath_parse(normalized_json_path).find(response.json())
            if not matches:
                raise ValueError(f"json_path '{normalized_json_path}' matched nothing")
            value = float(matches[0].value)
        else:
            value = float(response.text.strip())
        if dimension_index is not None:
            if kind == "stock":
                existing: list[float] = list(obj.initial_values) if obj.initial_values else [float(obj.initial_value)] * flat_dimensionality  # type: ignore[assignment]
                if 0 <= dimension_index < len(existing):
                    existing[dimension_index] = value
                    obj.initial_values = existing
            else:
                existing_values: list[float] = list(obj.values) if obj.values else [float(obj.value)] * flat_dimensionality  # type: ignore[assignment]
                if 0 <= dimension_index < len(existing_values):
                    existing_values[dimension_index] = value
                    obj.values = existing_values
        else:
            if kind == "stock":
                obj.initial_value = value
            else:
                obj.value = value
        return ExternalLoadRequest(name=obj.name, kind=kind, value=value, status="ok", dimension_index=dimension_index)
    except Exception as exc:
        return ExternalLoadRequest(name=obj.name, kind=kind, value=None, status="error", error=str(exc), dimension_index=dimension_index)


async def load_data_sources(db_session: AsyncSession, state_id: int, user_id: int) -> list[ExternalLoadRequest] | None:
    state = await get_state(db_session, state_id, user_id=user_id)
    if not state:
        return None

    stocks = (await db_session.execute(select(Stock).where(Stock.state_id == state_id))).scalars().all()
    params = (await db_session.execute(select(AuxiliaryVariable).where(AuxiliaryVariable.state_id == state_id))).scalars().all()

    raw_dimensionality = state.dimensionality or 1
    flat_dimensionality = math.prod(raw_dimensionality) if isinstance(raw_dimensionality, list) else raw_dimensionality

    targets: list[tuple] = []
    for stock_obj in stocks:
        if stock_obj.data_source:
            configs = stock_obj.data_source if isinstance(stock_obj.data_source, list) else [stock_obj.data_source]
            for cfg in configs:
                targets.append((stock_obj, "stock", cfg))
    for param_obj in params:
        if param_obj.data_source:
            configs = param_obj.data_source if isinstance(param_obj.data_source, list) else [param_obj.data_source]
            for cfg in configs:
                targets.append((param_obj, "parameter", cfg))

    results = await asyncio.gather(*[fetch_data_sources(obj, kind, cfg, flat_dimensionality) for obj, kind, cfg in targets])
    await db_session.commit()
    return list(results)
