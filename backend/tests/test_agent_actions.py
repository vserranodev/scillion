import pytest
from backend.agent import (
    _is_cancel_message,
    _is_confirm_message,
    _plan_actions,
    _sanitize_action_parameters,
)


# ── _plan_actions ─────────────────────────────────────────────────────────────

def test_plan_actions_create_stock():
    actions = _plan_actions("create stock Population 350000")
    assert len(actions) == 1
    act = actions[0]
    assert act.tool_name == "create_stock"
    assert act.write_action is True
    assert act.parameters["name"] == "Population"
    assert act.parameters["initial_value"] == 350000.0


def test_plan_actions_create_stock_float():
    actions = _plan_actions("create stock Revenue 12.5")
    assert len(actions) == 1
    assert actions[0].parameters["initial_value"] == 12.5


def test_plan_actions_update_stock():
    actions = _plan_actions("update stock 7 value 99.0")
    assert len(actions) == 1
    act = actions[0]
    assert act.tool_name == "update_stock"
    assert act.write_action is True
    assert act.parameters["stock_id"] == 7
    assert act.parameters["initial_value"] == 99.0


def test_plan_actions_no_match_returns_empty():
    assert _plan_actions("what are my stocks?") == []
    assert _plan_actions("show me the flows") == []
    assert _plan_actions("") == []


# ── _is_confirm_message / _is_cancel_message ──────────────────────────────────

@pytest.mark.parametrize("msg", ["confirm", "yes", "approve", "run", "execute", "confirm all"])
def test_confirm_messages(msg):
    assert _is_confirm_message(msg)
    assert _is_confirm_message(msg.upper())


@pytest.mark.parametrize("msg", ["cancel", "stop", "abort", "cancel pending"])
def test_cancel_messages(msg):
    assert _is_cancel_message(msg)


def test_confirm_does_not_match_random():
    assert not _is_confirm_message("maybe later")
    assert not _is_cancel_message("keep going")


# ── _sanitize_action_parameters ───────────────────────────────────────────────

def test_sanitize_known_tool_passes():
    params = _sanitize_action_parameters("create_stock", {"name": "GDP", "initial_value": 100.0})
    assert params["name"] == "GDP"


def test_sanitize_rejects_unknown_params():
    with pytest.raises(ValueError, match="Unknown parameters"):
        _sanitize_action_parameters("create_stock", {"name": "GDP", "unknown_field": 1})


def test_sanitize_rejects_unknown_tool():
    with pytest.raises(ValueError, match="Unknown tool"):
        _sanitize_action_parameters("nonexistent_tool", {"name": "x"})


def test_sanitize_rejects_too_many_params():
    overloaded = {f"p{i}": i for i in range(25)}
    with pytest.raises(ValueError, match="Too many parameters"):
        _sanitize_action_parameters("create_stock", overloaded)
