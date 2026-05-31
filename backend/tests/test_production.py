"""
Production integration test — runs against a live backend at BASE_URL.
Tests every user-facing behaviour end-to-end after the monolithic Parameter refactor.

Usage:
    python tests/test_production.py
    BASE_URL=http://localhost:8000 EMAIL=test@x.com PASSWORD=pass python tests/test_production.py
"""
import asyncio
import os
import sys
import time

import httpx

BASE_URL          = os.getenv("BASE_URL",          "http://localhost:8000")
EMAIL             = os.getenv("EMAIL",             "test@gmail.com")
PASSWORD          = os.getenv("PASSWORD",          "pass")
REGISTRATION_CODE = os.getenv("REGISTRATION_CODE", "")
API       = f"{BASE_URL}/api/v1"

PASS  = "\033[92m✓\033[0m"
FAIL  = "\033[91m✗\033[0m"
SKIP  = "\033[93m~\033[0m"
failures: list[str] = []


def check(label: str, condition: bool, detail: str = "") -> bool:
    if condition:
        print(f"  {PASS} {label}")
    else:
        print(f"  {FAIL} {label}{(' — ' + detail) if detail else ''}")
        failures.append(label)
    return condition


def section(title: str) -> None:
    print(f"\n{'─' * 55}")
    print(f"  {title}")
    print(f"{'─' * 55}")


# ── Auth ──────────────────────────────────────────────────────────────────────

async def register_or_login(client: httpx.AsyncClient) -> str:
    register_response = await client.post(f"{API}/auth/register", json={
        "email": EMAIL, "password": PASSWORD,
        "registration_password": REGISTRATION_CODE,
    })
    if register_response.status_code not in (200, 201, 400, 403):
        raise RuntimeError(f"Register failed: {register_response.text}")

    login_response = await client.post(f"{API}/auth/login", json={
        "email": EMAIL, "password": PASSWORD,
    })
    assert login_response.status_code == 200, f"Login failed: {login_response.text}"
    token = login_response.json()["access_token"]
    return token


# ── Demo / blueprint endpoints (no auth) ─────────────────────────────────────

async def test_demo(client: httpx.AsyncClient) -> None:
    section("DEMO — blueprint endpoints (no auth)")

    blueprints = ["gtm_sales_pipeline", "saas_growth", "manufacturing_operations"]
    for blueprint_id in blueprints:
        response = await client.get(f"{API}/demo/blueprint/{blueprint_id}")
        check(
            f"GET /demo/blueprint/{blueprint_id}",
            response.status_code == 200 and "parameters" in response.json(),
            response.text[:120],
        )

    response = await client.get(f"{API}/demo/simulate/gtm_sales_pipeline?steps=10&dt=1.0&dimensionality=5")
    data = response.json() if response.status_code == 200 else {}
    check("GET /demo/simulate/gtm_sales_pipeline", response.status_code == 200, response.text[:120])
    check("Demo simulate returns history", bool(data.get("history")), str(data)[:120])

    response = await client.get(f"{API}/demo/blueprint/nonexistent_blueprint_xyz")
    check("GET /demo/blueprint/nonexistent → 404", response.status_code == 404)


# ── Commands schema ───────────────────────────────────────────────────────────

async def test_commands(client: httpx.AsyncClient, headers: dict) -> None:
    section("COMMANDS — schema endpoint")

    response = await client.get(f"{API}/commands/schema", headers=headers)
    check("GET /commands/schema", response.status_code == 200, response.text[:120])
    data = response.json() if response.status_code == 200 else {}
    check(
        "Schema contains create_parameter",
        any("parameter" in key.lower() for key in data.keys()),
        str(list(data.keys()))[:120],
    )


# ── State CRUD ────────────────────────────────────────────────────────────────

async def test_state_crud(client: httpx.AsyncClient, headers: dict) -> str:
    section("STATE — CRUD")

    response = await client.post(f"{API}/states", headers=headers, json={
        "name": f"_prod_test_{int(time.time())}", "dimensionality": [3],
    })
    check("POST /states", response.status_code == 201, response.text[:120])
    state_id = response.json()["id"]

    response = await client.get(f"{API}/states/{state_id}", headers=headers)
    check("GET /states/{id}", response.status_code == 200)

    response = await client.patch(f"{API}/states/{state_id}", headers=headers, json={"name": f"_prod_test_{int(time.time())}_renamed"})
    check("PATCH /states/{id}", response.status_code == 200, response.text[:120])

    response = await client.get(f"{API}/states", headers=headers)
    check("GET /states list", response.status_code == 200)

    return str(state_id)


# ── Parameter CRUD ────────────────────────────────────────────────────────────

async def test_parameter_crud(client: httpx.AsyncClient, headers: dict, state_id: str) -> dict:
    section("PARAMETER — CRUD and validation")
    ids: dict = {}

    # Create stateful (no operation = static accumulator)
    response = await client.post(f"{API}/parameters", headers=headers, json={
        "state_id": int(state_id), "name": "population", "kind": "stateful",
        "value": 1000.0, "deviation": 0.05,
    })
    check("POST stateful no operation (static accumulator)", response.status_code == 201, response.text[:120])
    ids["population"] = response.json()["id"]

    # Create stateless constant
    response = await client.post(f"{API}/parameters", headers=headers, json={
        "state_id": int(state_id), "name": "growth_rate", "kind": "stateless",
        "value": 0.03,
    })
    check("POST stateless constant (no operation)", response.status_code == 201, response.text[:120])
    ids["growth_rate"] = response.json()["id"]

    # Create stateless computed — references stateful
    response = await client.post(f"{API}/parameters", headers=headers, json={
        "state_id": int(state_id), "name": "births", "kind": "stateless",
        "operation": "population * growth_rate",
    })
    check("POST stateless with operation referencing stateful", response.status_code == 201, response.text[:120])
    ids["births"] = response.json()["id"]

    # Set operation on stateful — references stateless
    response = await client.patch(f"{API}/parameters/{ids['population']}", headers=headers, json={
        "operation": "births",
    })
    check("PATCH stateful to add operation referencing stateless", response.status_code == 200, response.text[:120])

    # GET single
    response = await client.get(f"{API}/parameters/{ids['population']}", headers=headers)
    check("GET /parameters/{id}", response.status_code == 200)
    check("GET returns correct operation", response.json().get("operation") == "births")

    # GET all by state
    response = await client.get(f"{API}/parameters?state_id={state_id}", headers=headers)
    check("GET /parameters?state_id=", response.status_code == 200)
    check("Returns 3 parameters", len(response.json()) == 3, str(len(response.json())))

    # GET filtered by kind
    response = await client.get(f"{API}/parameters?state_id={state_id}&kind=stateful", headers=headers)
    check("GET /parameters?kind=stateful returns 1", len(response.json()) == 1)

    response = await client.get(f"{API}/parameters?state_id={state_id}&kind=stateless", headers=headers)
    check("GET /parameters?kind=stateless returns 2", len(response.json()) == 2)

    return ids


# ── Parameter validation guards ───────────────────────────────────────────────

async def test_parameter_validation(client: httpx.AsyncClient, headers: dict, state_id: str) -> None:
    section("PARAMETER — validation guards")

    # Reject unknown name in operation
    response = await client.post(f"{API}/parameters", headers=headers, json={
        "state_id": int(state_id), "name": "bad_param", "kind": "stateless",
        "operation": "nonexistent_variable * 2",
    })
    check("POST with unknown name in operation → 422", response.status_code == 422, response.text[:120])

    # Reject reserved name
    response = await client.post(f"{API}/parameters", headers=headers, json={
        "state_id": int(state_id), "name": "sin", "kind": "stateless", "value": 1.0,
    })
    check("POST with reserved name 'sin' → 422", response.status_code == 422, response.text[:120])

    # Reject duplicate name
    response = await client.post(f"{API}/parameters", headers=headers, json={
        "state_id": int(state_id), "name": "population", "kind": "stateless", "value": 0.0,
    })
    check("POST duplicate name → 409/422", response.status_code in (409, 422), response.text[:120])

    # Reject deleting parameter that is referenced in another's operation
    response = await client.get(f"{API}/parameters?state_id={state_id}", headers=headers)
    all_parameters = {p["name"]: p["id"] for p in response.json()}
    if "growth_rate" in all_parameters:
        response = await client.delete(f"{API}/parameters/{all_parameters['growth_rate']}", headers=headers)
        check("DELETE referenced parameter → 409", response.status_code == 409, response.text[:120])


# ── Multi-dimensional parameters ──────────────────────────────────────────────

async def test_multidimensional(client: httpx.AsyncClient, headers: dict, state_id: str) -> None:
    section("PARAMETER — multi-dimensional value and deviation")

    response = await client.post(f"{API}/parameters", headers=headers, json={
        "state_id": int(state_id), "name": "segment_population",
        "kind": "stateful", "value": [100.0, 200.0, 300.0], "deviation": [0.05, 0.02, 0.03],
    })
    check("POST stateful with list value and deviation", response.status_code == 201, response.text[:120])
    if response.status_code == 201:
        data = response.json()
        check("Value stored as list", isinstance(data["value"], list) and len(data["value"]) == 3)
        check("Deviation stored as list", isinstance(data["deviation"], list) and len(data["deviation"]) == 3)
        await client.delete(f"{API}/parameters/{data['id']}", headers=headers)


# ── Simulation ────────────────────────────────────────────────────────────────

async def test_simulation(client: httpx.AsyncClient, headers: dict) -> tuple[int | None, int | None]:
    section("SIMULATION — forward pass (multiple blueprints)")

    test_blueprints = [
        "gtm_sales_pipeline",
        "drone_combined",
        "investment_firm_multi_strategy",
        "psychological_behaviour",
    ]

    primary_state_id = None
    primary_simulation_id = None

    async def _apply_blueprint(blueprint_id: str) -> int | None:
        response = await client.post(f"{API}/blueprints/{blueprint_id}/apply", headers=headers)
        if response.status_code in (200, 201):
            return response.json().get("state_id") or response.json().get("id")
        if response.status_code == 409:
            # Extract the conflicting name from the error and delete that state
            import re
            match = re.search(r"named '([^']+)'", response.text)
            if match:
                conflict_name = match.group(1)
                states_response = await client.get(f"{API}/states", headers=headers)
                if states_response.status_code == 200:
                    for existing_state in states_response.json():
                        if existing_state.get("name") == conflict_name:
                            await client.delete(f"{API}/states/{existing_state['id']}", headers=headers)
                            break
            # Retry once
            retry = await client.post(f"{API}/blueprints/{blueprint_id}/apply", headers=headers)
            if retry.status_code in (200, 201):
                return retry.json().get("state_id") or retry.json().get("id")
        return None

    for blueprint_id in test_blueprints:
        blueprint_state_id = await _apply_blueprint(blueprint_id)
        check(f"Apply {blueprint_id}", blueprint_state_id is not None)
        if blueprint_state_id is None:
            continue

        response = await client.post(f"{API}/simulation/simulate", headers=headers, json={
            "state_id": blueprint_state_id, "steps": 10, "dt": 1.0,
        })
        check(f"Simulate {blueprint_id}", response.status_code == 200, response.text[:120])
        data = response.json() if response.status_code == 200 else {}
        check(f"History non-empty ({blueprint_id})", bool(data.get("history")), str(list(data.keys()))[:80])

        if primary_state_id is None and response.status_code == 200:
            primary_state_id = blueprint_state_id
            ops_response = await client.get(f"{API}/simulation/operations?state_id={blueprint_state_id}", headers=headers)
            simulations = ops_response.json() if ops_response.status_code == 200 else []
            primary_simulation_id = simulations[0]["id"] if simulations else None
            if primary_simulation_id:
                single = await client.get(f"{API}/simulation/operations/{primary_simulation_id}", headers=headers)
                check("GET /simulation/operations/{id}", single.status_code == 200)
        else:
            # Clean up non-primary blueprint states
            await client.delete(f"{API}/states/{blueprint_state_id}", headers=headers)

    return primary_state_id, primary_simulation_id


# ── Optimization ──────────────────────────────────────────────────────────────

async def test_optimization(client: httpx.AsyncClient, headers: dict, blueprint_state_id: int | None) -> None:
    section("OPTIMIZATION — tune constant parameters (blueprint state)")

    if blueprint_state_id is None:
        check("POST optimize", False, "No blueprint state available")
        return

    # Find a stateless constant (no operation) to use as tunable
    params_response = await client.get(f"{API}/parameters?state_id={blueprint_state_id}&kind=stateless", headers=headers)
    all_stateless = params_response.json() if params_response.status_code == 200 else []
    tunable = [p for p in all_stateless if not p.get("operation")]
    stateful_response = await client.get(f"{API}/parameters?state_id={blueprint_state_id}&kind=stateful", headers=headers)
    all_stateful = stateful_response.json() if stateful_response.status_code == 200 else []

    if not tunable or not all_stateful:
        check("POST optimize", False, "Blueprint has no suitable tunable/target parameters")
        return

    target_id = all_stateful[0]["id"]
    tunable_id = tunable[0]["id"]
    target_value = (all_stateful[0].get("value") or 100)
    if isinstance(target_value, list):
        target_value = target_value[0] * 1.1
    else:
        target_value = float(target_value) * 1.1

    try:
        response = await client.post(f"{API}/simulation/optimize", headers=headers, json={
            "state_id": blueprint_state_id,
            "target_parameter_id": target_id,
            "tunable_parameter_ids": [tunable_id],
            "steps": 10, "dt": 1.0,
            "epochs": 5, "learning_rate": 0.01,
            "target_value": target_value,
        })
        check("POST optimize (stateful target, stateless constant tunable)", response.status_code == 200, response.text[:200])
        data = response.json() if response.status_code == 200 else {}
        check("Optimization returns epoch history", bool(data.get("epoch_history")), str(data)[:120])
        check("Optimization returns tuned values", bool(data.get("optimized_parameters")), str(data)[:120])
    except Exception as optimize_error:
        check("POST optimize (stateful target, stateless constant tunable)", False, str(optimize_error)[:120])

    # Reject optimizing a computed parameter (has operation)
    computed = [p for p in all_stateless if p.get("operation")]
    if computed:
        response = await client.post(f"{API}/simulation/optimize", headers=headers, json={
            "state_id": blueprint_state_id,
            "target_parameter_id": target_id,
            "tunable_parameter_ids": [computed[0]["id"]],
            "steps": 5, "dt": 1.0, "epochs": 3,
            "target_value": target_value,
        })
        check("Optimize computed parameter (has operation) → 400/422", response.status_code in (400, 422), response.text[:200])


# ── Bulk simulation ───────────────────────────────────────────────────────────

async def test_bulk_simulation(client: httpx.AsyncClient, headers: dict, blueprint_state_id: int | None) -> None:
    section("SIMULATION — bulk (two blueprint states)")

    if blueprint_state_id is None:
        check("POST /simulation/simulate-bulk", False, "No blueprint state available")
        return

    # Duplicate the blueprint state to get a second one
    dup_response = await client.post(f"{API}/states/{blueprint_state_id}/duplicate", headers=headers)
    if dup_response.status_code == 201:
        dup_state_id = dup_response.json()["id"]
        response = await client.post(f"{API}/simulation/simulate-bulk", headers=headers, json={
            "state_ids": [blueprint_state_id, dup_state_id], "steps": 5, "dt": 1.0,
        })
        check("POST /simulation/simulate-bulk", response.status_code == 200, response.text[:200])
        data = response.json() if response.status_code == 200 else {}
        check("Bulk returns runs for both states", len(data.get("runs", [])) == 2, str(len(data.get("runs", []))))
        await client.delete(f"{API}/states/{dup_state_id}", headers=headers)
    else:
        check("POST /simulation/simulate-bulk", False, "Could not duplicate blueprint state for bulk test")


# ── Duplicate state ───────────────────────────────────────────────────────────

async def test_duplicate_state(client: httpx.AsyncClient, headers: dict, state_id: str) -> str | None:
    section("STATE — duplicate")

    response = await client.post(f"{API}/states/{state_id}/duplicate", headers=headers)
    check("POST /states/{id}/duplicate", response.status_code == 201, response.text[:120])
    if response.status_code == 201:
        duplicate_id = str(response.json()["id"])
        response = await client.get(f"{API}/parameters?state_id={duplicate_id}", headers=headers)
        check("Duplicated state has all 3 parameters", len(response.json()) == 3, str(len(response.json())))
        return duplicate_id
    return None


# ── Blueprints (authenticated) ────────────────────────────────────────────────

async def test_blueprints_auth(client: httpx.AsyncClient, headers: dict) -> None:
    section("BLUEPRINTS — list and apply (authenticated)")

    response = await client.get(f"{API}/blueprints", headers=headers)
    check("GET /blueprints", response.status_code == 200, response.text[:120])
    blueprints = response.json() if response.status_code == 200 else []
    check("At least one blueprint returned", len(blueprints) > 0, str(len(blueprints)))

    if blueprints:
        blueprint_id = blueprints[0]["id"] if isinstance(blueprints[0], dict) else blueprints[0]
        response = await client.post(f"{API}/blueprints/{blueprint_id}/apply", headers=headers)
        check(f"POST /blueprints/{blueprint_id}/apply", response.status_code in (200, 201), response.text[:200])
        if response.status_code in (200, 201):
            new_state_id = response.json().get("id") or response.json().get("state_id")
            if new_state_id:
                params_response = await client.get(f"{API}/parameters?state_id={new_state_id}", headers=headers)
                check("Blueprint-applied state has parameters", len(params_response.json()) > 0)
                sim_response = await client.post(f"{API}/simulation/simulate", headers=headers, json={
                    "state_id": new_state_id, "steps": 5, "dt": 1.0,
                })
                check("Blueprint state simulates successfully", sim_response.status_code == 200, sim_response.text[:200])
                await client.delete(f"{API}/states/{new_state_id}", headers=headers)


# ── Cleanup ───────────────────────────────────────────────────────────────────

async def test_actions(client: httpx.AsyncClient, headers: dict) -> None:
    section("ACTIONS — CRUD, approval, execution")

    # Need an operation to attach actions to — schedule one on a blueprint state
    bp_response = await client.get(f"{API}/blueprints", headers=headers)
    if bp_response.status_code != 200 or not bp_response.json():
        check("ACTIONS — blueprint available", False, "no blueprints found, skipping"); return
    blueprint_id = bp_response.json()[0]["id"]

    apply_response = await client.post(f"{API}/blueprints/{blueprint_id}/apply", headers=headers)
    if apply_response.status_code == 409:
        # Conflict — delete the existing state and retry
        import re as _re
        match = _re.search(r"named '([^']+)'", apply_response.text)
        if match:
            states_r = await client.get(f"{API}/states", headers=headers)
            for s in (states_r.json() if states_r.status_code == 200 else []):
                if s.get("name") == match.group(1):
                    await client.delete(f"{API}/states/{s['id']}", headers=headers)
                    break
        apply_response = await client.post(f"{API}/blueprints/{blueprint_id}/apply", headers=headers)
    if apply_response.status_code not in (200, 201):
        check("ACTIONS — apply blueprint", False, f"status {apply_response.status_code}"); return
    state_id = apply_response.json().get("id") or apply_response.json().get("state_id")
    if not state_id:
        check("ACTIONS — apply blueprint", False, f"no id in response: {apply_response.text[:100]}"); return
    check("ACTIONS — blueprint applied", True)

    # Schedule a minimal operation (future start so it doesn't fire during test)
    import datetime
    start = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=1)).isoformat()
    op_response = await client.post(f"{API}/simulation/simulate", headers=headers, json={
        "state_id": state_id, "steps": 2, "dt": 1.0,
        "time_config": {"start_time": start, "timestep_unit": "hour", "delta_t": 1},
        "name": "action-test-op", "save": True,
    })
    if op_response.status_code not in (200, 201):
        check("ACTIONS — create operation", False, f"status {op_response.status_code}: {op_response.text[:100]}"); return
    # Fetch the operation ID from the operations list
    ops_response = await client.get(f"{API}/simulation/operations?state_id={state_id}", headers=headers)
    ops = ops_response.json() if ops_response.status_code == 200 else []
    operation = next((o for o in ops if o.get("name") == "action-test-op"), None)
    if not operation:
        check("ACTIONS — create operation", False, "operation not found after creation"); return
    operation_id = operation["id"]
    check("ACTIONS — operation created", True)

    # Create action
    action_payload = {
        "name": "Test webhook",
        "config": {"url": "https://httpbin.org/post", "method": "POST", "body_template": {"ping": "{{order_pipeline}}"}},
        "trigger_condition": {"parameter": "order_pipeline", "operator": "<", "value": 99999},
    }
    create_response = await client.post(f"{API}/operations/{operation_id}/actions", headers=headers, json=action_payload)
    check("POST /operations/{id}/actions — 201", create_response.status_code == 201)
    if create_response.status_code != 201: return
    action = create_response.json()
    action_id = action["id"]

    check("action status is ready",     action["status"] == "ready")
    check("trigger_condition saved",    action["trigger_condition"] is not None)
    check("credentials stripped",       "token" not in action["config"] and "api_key" not in action["config"])
    check("body_template saved",        action["config"].get("body_template") == {"ping": "{{order_pipeline}}"})

    # List actions
    list_response = await client.get(f"{API}/operations/{operation_id}/actions", headers=headers)
    check("GET /operations/{id}/actions — 200", list_response.status_code == 200)
    check("action appears in list",     any(a["id"] == action_id for a in list_response.json()))

    # Get single action
    get_response = await client.get(f"{API}/actions/{action_id}", headers=headers)
    check("GET /actions/{id} — 200",    get_response.status_code == 200)

    # Update action
    update_response = await client.patch(f"{API}/actions/{action_id}", headers=headers, json={
        "name": "Updated webhook",
        "config": {"url": "https://httpbin.org/post", "method": "POST"},
    })
    check("PATCH /actions/{id} — 200",  update_response.status_code == 200)
    check("name updated",               update_response.json()["name"] == "Updated webhook")

    # Propose action (pending_approval)
    propose_response = await client.post(f"{API}/actions/{action_id}/propose?trigger_note=manual+test", headers=headers)
    check("POST /actions/{id}/propose — 200", propose_response.status_code == 200)
    check("status is pending_approval", propose_response.json()["status"] == "pending_approval")

    # Test endpoint
    test_response = await client.post(f"{API}/actions/test", headers=headers, json={
        "config": {"url": "https://httpbin.org/post", "method": "POST", "body_template": {"value": 42}},
        "operation_id": operation_id,
    })
    check("POST /actions/test — 200",   test_response.status_code == 200)
    test_result = test_response.json()
    check("test returns status_code",   "status_code" in test_result)
    check("httpbin responded 200",      test_result.get("status_code") == 200)

    # Reject action
    reject_response = await client.post(f"{API}/actions/{action_id}/reject", headers=headers)
    check("POST /actions/{id}/reject — 200", reject_response.status_code == 200)
    check("status is rejected",         reject_response.json()["status"] == "rejected")

    # Delete action
    delete_response = await client.delete(f"{API}/actions/{action_id}", headers=headers)
    check("DELETE /actions/{id} — 204", delete_response.status_code == 204)

    # Confirm deleted
    get_deleted = await client.get(f"{API}/actions/{action_id}", headers=headers)
    check("GET deleted action — 404",   get_deleted.status_code == 404)

    # Cleanup
    await client.delete(f"{API}/simulations/{operation_id}", headers=headers)
    await client.delete(f"{API}/states/{state_id}", headers=headers)


async def cleanup(client: httpx.AsyncClient, headers: dict, state_id: str, duplicate_id: str | None) -> None:
    section("CLEANUP")
    response = await client.delete(f"{API}/states/{state_id}", headers=headers)
    check(f"DELETE test state {state_id}", response.status_code == 204)
    if duplicate_id:
        response = await client.delete(f"{API}/states/{duplicate_id}", headers=headers)
        check(f"DELETE duplicate state {duplicate_id}", response.status_code == 204)


# ── Main ──────────────────────────────────────────────────────────────────────

async def main() -> None:
    print(f"\n{'═' * 55}")
    print(f"  SCILLION PRODUCTION TEST SUITE")
    print(f"  {BASE_URL}")
    print(f"{'═' * 55}")

    async with httpx.AsyncClient(timeout=120.0) as client:
        # Check server is up
        try:
            response = await client.get(f"{BASE_URL}/docs")
            if response.status_code not in (200, 404):
                print(f"\n{FAIL} Server not reachable at {BASE_URL}")
                sys.exit(1)
        except Exception as error:
            print(f"\n{FAIL} Cannot connect to {BASE_URL}: {error}")
            sys.exit(1)

        print(f"\n  Authenticating as {EMAIL}...")
        try:
            token = await register_or_login(client)
        except Exception as error:
            print(f"  {FAIL} Auth failed: {error}")
            sys.exit(1)
        print(f"  {PASS} Authenticated")

        headers = {"Authorization": f"Bearer {token}"}

        await test_demo(client)
        await test_commands(client, headers)

        state_id = await test_state_crud(client, headers)
        await test_parameter_crud(client, headers, state_id)
        await test_parameter_validation(client, headers, state_id)
        await test_multidimensional(client, headers, state_id)
        blueprint_state_id, _ = await test_simulation(client, headers)
        try:
            await test_optimization(client, headers, blueprint_state_id)
        except Exception as optimization_error:
            check("OPTIMIZATION section", False, f"Server crashed: {str(optimization_error)[:80]}")
        try:
            await test_bulk_simulation(client, headers, blueprint_state_id)
        except Exception as bulk_error:
            check("BULK SIMULATION section", False, f"Server crashed: {str(bulk_error)[:80]}")
        duplicate_id = await test_duplicate_state(client, headers, state_id)
        await test_blueprints_auth(client, headers)
        await test_actions(client, headers)
        if blueprint_state_id:
            await client.delete(f"{API}/states/{blueprint_state_id}", headers=headers)
        await cleanup(client, headers, state_id, duplicate_id)

    print(f"\n{'═' * 55}")
    if failures:
        print(f"  {FAIL} {len(failures)} FAILED:")
        for failure in failures:
            print(f"     · {failure}")
    else:
        print(f"  {PASS} ALL TESTS PASSED")
    print(f"{'═' * 55}\n")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    asyncio.run(main())
