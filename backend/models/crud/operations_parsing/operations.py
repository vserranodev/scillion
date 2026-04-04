import ast
import re
import numpy as np

"""
Utilities to parse and safely evaluate flow operation expressions.

Why this module exists:
- Formulas are stored as strings in DATABASE (for example: "x0 * x1 - 10").
- Using eval() directly on string expressions is risky in API/backoffice systems:
  even with restrictions, it executes Python source dynamically and is harder to
  audit and constrain long-term.
- AST means "Abstract Syntax Tree": Python converts expression text into a tree
  of nodes (operators, variables, constants). We can inspect this tree and only
  allow a small safe subset for our domain.
- Flow in this module:
  1) parse expression text -> AST
  2) validate every AST node is allowed
  3) evaluate the validated AST against runtime values (x0, x1, x2, ...)
"""


_BINARY_OPERATIONS: dict[type[ast.AST], callable] = {
    ast.Add: lambda a, b: a + b,
    ast.Sub: lambda a, b: a - b,
    ast.Mult: lambda a, b: a * b,
    ast.Div: lambda a, b: a / b,
    ast.Pow: lambda a, b: a**b,
}

_UNARY_OPERATIONS: dict[type[ast.AST], callable] = {
    ast.UAdd: lambda a: a,
    ast.USub: lambda a: -a,
}

_COMPARE_OPERATIONS: dict[type[ast.AST], callable] = {
    ast.Gt: lambda a, b: a > b,
    ast.Lt: lambda a, b: a < b,
    ast.GtE: lambda a, b: a >= b,
    ast.LtE: lambda a, b: a <= b,
    ast.Eq: lambda a, b: a == b,
    ast.NotEq: lambda a, b: a != b,
}


def _normalize_comparison_result(value):
    """
    Normalize comparison outputs for arithmetic gating.

    - Element-like values are returned as-is (their own operators handle math).
    - NumPy/Python bool outputs are converted to float(0/1), preserving shape.
    - Numeric values are returned unchanged.
    """
    if hasattr(value, "value") and hasattr(value, "operands"):
        return value

    array = np.asarray(value)
    if array.dtype == np.bool_:
        return array.astype(np.float64)
    if isinstance(value, (bool, np.bool_)):
        return float(value)
    return value


def _validate_operation_node(node: ast.AST):
    """
    Validate one AST node recursively against the allowed grammar.

    Allowed expression language:
    - binary ops: +, -, *, /, **
    - unary ops: +x, -x
    - comparison ops: >, <, >=, <=, ==, !=
    - variable names: any valid identifier (e.g., population, birth_rate, x0)
    - numeric constants: int/float

    Everything else (calls, attributes, indexing, comprehensions, etc.) is
    rejected to keep formulas deterministic and safe.
    """
    if isinstance(node, ast.Expression):
        _validate_operation_node(node.body)
        return

    if isinstance(node, ast.BinOp):
        if type(node.op) not in _BINARY_OPERATIONS:
            raise ValueError("Unsupported operator in operation expression.")
        _validate_operation_node(node.left)
        _validate_operation_node(node.right)
        return

    if isinstance(node, ast.UnaryOp):
        if type(node.op) not in _UNARY_OPERATIONS:
            raise ValueError("Unsupported unary operator in operation expression.")
        _validate_operation_node(node.operand)
        return

    if isinstance(node, ast.Compare):
        _validate_operation_node(node.left)
        for compare_operator, comparator in zip(node.ops, node.comparators):
            if type(compare_operator) not in _COMPARE_OPERATIONS:
                raise ValueError("Unsupported comparison operator in operation expression.")
            _validate_operation_node(comparator)
        return

    if isinstance(node, ast.Name):
        # Allow any valid Python identifier (named variables like "population", "birth_rate")
        if not node.id.isidentifier():
            raise ValueError("Variable names must be valid identifiers.")
        return

    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return

    raise ValueError("Invalid token in operation expression.")


def parse_operation(operation_expression: str, operand_names: list[str] = None):
    """
    Parse formula text and return a validated representation.

    If operand_names provided, skip AST validation since the blueprint schema
    already validated the formula. Return a simple holder with the expression string.

    - ast.parse(..., mode="eval") ensures we parse only a single expression, not full Python statements.
    - Then _validate_node(...) enforces our allowed subset.
    - If syntax or tokens are invalid, ValueError is raised with a clear message.
    """
    # For expressions with named operands, skip AST parsing (Blueprint already validated)
    if operand_names:
        class NamedExpression:
            def __init__(self, expr_str, names):
                self.expression_str = expr_str
                self.operand_names = names
        return NamedExpression(operation_expression, operand_names)

    try:
        parsed_expression = ast.parse(operation_expression, mode="eval")
    except SyntaxError as exc:
        raise ValueError("Operation expression has invalid syntax.") from exc

    _validate_operation_node(parsed_expression)
    return parsed_expression


def _evaluate_expression(parsed_operation: ast.AST, local_scope: dict[str, object]):
    """
    Evaluate a previously validated AST tree using runtime variable bindings.

    local_scope maps expression symbols to values, for example:
    {"x0": 10.0, "x1": 2.5}

    Because evaluation is tree-based and constrained to allowed node types,
    execution stays within the intended math subset.
    """
    if isinstance(parsed_operation, ast.Expression):
        return _evaluate_expression(parsed_operation.body, local_scope)

    if isinstance(parsed_operation, ast.BinOp):
        left_value = _evaluate_expression(parsed_operation.left, local_scope)
        right_value = _evaluate_expression(parsed_operation.right, local_scope)
        return _BINARY_OPERATIONS[type(parsed_operation.op)](left_value, right_value)

    if isinstance(parsed_operation, ast.UnaryOp):
        operand_value = _evaluate_expression(parsed_operation.operand, local_scope)
        return _UNARY_OPERATIONS[type(parsed_operation.op)](operand_value)

    if isinstance(parsed_operation, ast.Compare):
        left_value = _evaluate_expression(parsed_operation.left, local_scope)
        chained_result = None

        for compare_operator, comparator in zip(parsed_operation.ops, parsed_operation.comparators):
            right_value = _evaluate_expression(comparator, local_scope)
            current_result = _COMPARE_OPERATIONS[type(compare_operator)](left_value, right_value)
            current_result = _normalize_comparison_result(current_result)

            chained_result = (
                current_result if chained_result is None else chained_result * current_result
            )
            left_value = right_value

        return chained_result

    if isinstance(parsed_operation, ast.Name):
        if parsed_operation.id not in local_scope:
            raise ValueError(f"Unknown variable {parsed_operation.id} in operation expression.")
        return local_scope[parsed_operation.id]

    if isinstance(parsed_operation, ast.Constant):
        return parsed_operation.value

    raise ValueError("Invalid operation expression.")


def build_operation(operation_expr: str, operand_names: list[str] = None):
    """
    Compile expression text into a callable used by the simulation engine.

    Supports named identifiers (including display names with spaces):
    - Named: "Paying Customers * Monthly Revenue" → called with named kwargs or objects
    - Supports mixing with positional args for backwards compatibility

    Args:
        operation_expr: Formula string (may use display names)
        operand_names: List of valid variable names (to handle spaces in names)

    Example (named):
    - operation_expr = "population * birth_rate"
    - operation = build_operation(operation_expr)
    - operation(population=stock_obj, birth_rate=param_obj) -> result

    Example (positional):
    - operation_expr = "population * birth_rate"
    - operation = build_operation(operation_expr)
    - operation(stock_obj, param_obj) -> x0=stock_obj, x1=param_obj (legacy)

    The expression is parsed/validated once, then reused for each call.
    """
    parsed_expression = parse_operation(operation_expr, operand_names=operand_names)

    # Check if this is a NamedExpression (has operand_names)
    is_named_expression = hasattr(parsed_expression, 'operand_names')

    def operation(*args, **kwargs):
        # Build local scope from both positional args (legacy x0, x1 format)
        # NAMED kwargs (format with entity names)
        local_scope = {}

        for i, value in enumerate(args):
            local_scope[f"x{i}"] = value

        for name, value in kwargs.items():
            if hasattr(value, 'value'):
                local_scope[name] = value.value
            else:
                local_scope[name] = value

        # For named expressions, just return the parsed expression (which is a placeholder)
        # The actual evaluation will be done by _wrap_named_operation
        if is_named_expression:
            return parsed_expression.expression_str

        return _evaluate_expression(parsed_expression, local_scope)

    return operation
