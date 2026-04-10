from __future__ import annotations
import io
import numpy as np
import torch


class Embedding:
    """
    Static snapshot of a simulation run as a float32 tensor.
    Shape: [T+1, n_vars, D] — steps × variables × realizations.
    D=1 for scalar simulations; D=dimensionality for Monte Carlo.

    Constructed once (when the user explicitly triggers it), stored, and reused
    until the state changes and the user regenerates it.
    """

    def __init__(self, tensor: torch.Tensor, variable_names: list[str]):
        self.tensor = tensor          # [T+1, n_vars, D]
        self.variable_names = variable_names

    @property
    def steps(self) -> int:
        return self.tensor.shape[0] - 1

    @property
    def n_vars(self) -> int:
        return self.tensor.shape[1]

    @property
    def dimensionality(self) -> int:
        return self.tensor.shape[2]

    # ── Construction ─────────────────────────────────────────────────────────

    @classmethod
    def builder(cls, history: dict, variable_names: list[str]) -> "Embedding":
        """Build from the dict returned by State.simulate()."""
        cols = []
        for name in variable_names:
            array = np.asarray(history[name], dtype=np.float32)  # [T+1] or [T+1, D]
            if array.ndim == 1:
                array = array[:, np.newaxis]                        # → [T+1, 1]
            cols.append(array)
        matrix = np.stack(cols, axis=1)                        # [T+1, n_vars, D]
        return cls(tensor=torch.from_numpy(matrix), variable_names=variable_names)

    # ── Serialization ─────────────────────────────────────────────────────────

    def to_bytes(self) -> bytes:
        buf = io.BytesIO()
        torch.save({"tensor": self.tensor, "variable_names": self.variable_names}, buf)
        return buf.getvalue()

    @classmethod
    def from_bytes(cls, data: bytes) -> "Embedding":
        payload = torch.load(io.BytesIO(data), weights_only=True)
        return cls(tensor=payload["tensor"], variable_names=payload["variable_names"])
