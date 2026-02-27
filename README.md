# DotVector

Differentiable programming and system dynamics modeling engine.

## Brief summary

DotVector is a framework that combines **automatic differentiation (autograd)** with **system dynamics** concepts. It allows building computational graphs, computing gradients via backpropagation, and modeling dynamic systems with stocks, flows and auxiliary variables.

### Core components

- **`Element`** — Scalar node in the computational graph with autograd support. thanks to @karpathy.        Supports arithmetic operations (`+`, `-`, `*`, `/`, `**`) and non-linear activation functions (like `tanh`), with automatic gradient computation via backpropagation.
- **`Variable`** — Auxiliary variable in system dynamics. Wraps an operation over operands and updates dynamically.
- **`Dimension`** — Stock in system dynamics. Represents an accumulated quantity that changes through flows.
- **`Flow`** — Flow in system dynamics. Composed of auxiliary variables that interact with each other.
- **`State`** — System state, made up of a set of dimensions.

## Project Structure

```
dotvector/
├── backend/
│   ├── src/
│   │   ├── config.py       # Configuration via Pydantic Settings
│   │   ├── database.py     # Async PostgreSQL connection with SQLAlchemy
│   │   ├── main.py         # FastAPI entry point
│   │   └── state.py        # Autograd engine & system dynamics
│   └── utils/
│       └── utils.py        # Utilities
├── Makefile                # Install, test, format & lint commands
├── requirements.txt        # Project dependencies
└── README.md
```
