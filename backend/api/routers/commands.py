from fastapi import APIRouter
from schemas.state import StateCreate, StateUpdate
from schemas.stock import StockCreate, StockUpdate
from schemas.auxiliary_variable import AuxiliaryVariableCreate, AuxiliaryVariableUpdate
from schemas.flow import FlowCreate, FlowUpdate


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
    # BLUEPRINT
    "blueprint": (None, "Blueprint", "Start from a pre-built model template"),

    # CREATE
    "create_state": (StateCreate, "Create Model", "Create a new system dynamics model"),
    "create_stock": (StockCreate, "Create Stock", "Add a stock (level) to your model"),
    "create_auxiliary_variable": (AuxiliaryVariableCreate, "Create Variable", "Add a helper variable (operands added as part of creation)"),
    "create_flow": (FlowCreate, "Create Flow", "Add a flow between stocks (operands added as part of creation)"),

    # UPDATE
    "update_state": (StateUpdate, "Update Model", "Modify model properties"),
    "update_stock": (StockUpdate, "Update Stock", "Modify stock properties"),
    "update_auxiliary_variable": (AuxiliaryVariableUpdate, "Update Variable", "Modify variable properties"),
    "update_flow": (FlowUpdate, "Update Flow", "Modify flow properties"),

    # DELETE
    "delete_state": (None, "Delete Model", "Remove a model"),
    "delete_stock": (None, "Delete Stock", "Remove a stock"),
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
