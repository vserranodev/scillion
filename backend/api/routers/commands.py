from fastapi import APIRouter
from schemas.state import StateCreate, StateUpdate
from schemas.parameter import ParameterCreate, ParameterUpdate


router = APIRouter(prefix="/commands", tags=["commands"])


def extract_fields(model):
    schema = model.model_json_schema()
    properties = schema.get("properties", {})
    required = set(schema.get("required", []))
    fields = []
    for name, info in properties.items():
        fields.append({
            "name": name,
            "type": info.get("type", "string"),
            "required": name in required,
            "description": info.get("description", ""),
            "default": info.get("default"),
            "maxLength": info.get("maxLength"),
        })
    return fields


COMMANDS = {
    # ACTIONS
    "simulate": (None, "Simulate", "Run the model forward in time and analyse the results"),

    # CREATE
    "create_state":     (StateCreate,     "Create Model",     "Create a new causal dynamics model"),
    "create_parameter": (ParameterCreate, "Create Parameter", "Add a stateful or stateless parameter to your model"),

    # UPDATE
    "update_state":     (StateUpdate,     "Update Model",     "Modify model properties"),
    "update_parameter": (ParameterUpdate, "Update Parameter", "Modify parameter properties"),

    # DELETE
    "delete_state":     (None, "Delete Model",     "Remove a model"),
    "delete_parameter": (None, "Delete Parameter", "Remove a parameter"),
}


@router.get("/schema", summary="get_command_schemas", operation_id="get_command_schemas")
async def get_command_schemas():
    result = {}
    for name, command_info in COMMANDS.items():
        model, label, description = command_info
        result[name] = {
            "label": label,
            "description": description,
            "fields": extract_fields(model) if model else [],
        }
    return result
