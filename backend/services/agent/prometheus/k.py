"""
Koopman layer — the spectral embedding of many-model thinking.

A model's "fingerprint"is the eigenvalue spectrum of the Hessian of its
declared equations output w.r.t. its parameters: it captures the coupling structure
(the dynamical form), invariant to variable relabeling. Distance in this space
means "structurally similar dynamics".

Pipeline:  engine State ──to torch──▶ forward ──autograd──▶ Hessian
           ──▶ KEmbeddings (spectrum) ──▶ distance measure.
"""
import os
import sys

import numpy as np
import torch

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..")))
from backend.engine import Element


class TorchElement(Element):
    """Torch-backed Element: same operator semantics (comparisons → 0/1 floats), but
    `.value` is a torch tensor, so the forward pass builds a torch autograd graph and
    gradients come from double-backward. The inherited NumPy backprop is unused."""

    @staticmethod
    def tensor(x):
        return x.value if isinstance(x, TorchElement) else x if torch.is_tensor(x) else torch.tensor(float(x))

    def __init__(self, x):
        self.value = TorchElement.tensor(x)

    def __add__(self, other):      return TorchElement(self.value + TorchElement.tensor(other))
    def __radd__(self, other):     return TorchElement(TorchElement.tensor(other) + self.value)
    def __sub__(self, other):      return TorchElement(self.value - TorchElement.tensor(other))
    def __rsub__(self, other):     return TorchElement(TorchElement.tensor(other) - self.value)
    def __mul__(self, other):      return TorchElement(self.value * TorchElement.tensor(other))
    def __rmul__(self, other):     return TorchElement(TorchElement.tensor(other) * self.value)
    def __truediv__(self, other):  return TorchElement(self.value / TorchElement.tensor(other))
    def __rtruediv__(self, other): return TorchElement(TorchElement.tensor(other) / self.value)
    def __pow__(self, other):      return TorchElement(self.value ** TorchElement.tensor(other))
    def __rpow__(self, other):     return TorchElement(TorchElement.tensor(other) ** self.value)
    def __neg__(self):             return TorchElement(-self.value)
    def __abs__(self):             return TorchElement(torch.abs(self.value))

    # comparisons return 0/1 floats (like the NumPy Element), not bools
    def __gt__(self, other):       return TorchElement((self.value > TorchElement.tensor(other)).float())
    def __lt__(self, other):       return TorchElement((self.value < TorchElement.tensor(other)).float())
    def __ge__(self, other):       return TorchElement((self.value >= TorchElement.tensor(other)).float())
    def __le__(self, other):       return TorchElement((self.value <= TorchElement.tensor(other)).float())
    def __eq__(self, other):       return TorchElement((self.value == TorchElement.tensor(other)).float())
    def __ne__(self, other):       return TorchElement((self.value != TorchElement.tensor(other)).float())


class KEmbeddings:
    """
    Spectral embedding of a system from a (symmetric) matrix — its Hessian.

    The fingerprint is the eigenvalue spectrum: it captures the dynamical form,
    invariant to variable relabeling, so distance means "structurally similar".
    Two views:
      - spectrum()  : the full sorted eigenvalues  — same-size models, max resolution.
      - moments(k)  : signed-log (1/n)·tr(H^k)      — fixed length, any size.

    Build one from a NumPy-engine State with `KEmbeddings.embed(state)`.
    """

    def __init__(self, embeddings_local: np.asarray, embeddings_global: np.asarray, weight_init_lambda: float = 0.01):
        self.embeddings_local = embeddings_local
        self.embeddings_global = embeddings_global
        self.shape = embeddings_local.shape
        self.weight_init_lambda = weight_init_lambda
        self.weights = np.random.rand(*self.shape) * self.weight_init_lambda
        self._eigenvalues = None

    def _encode(self):
        ### Input: input space embeddings
        ### Output: k space embeddings

        ### Ax = b / A? = TRANSFORMATION MATRIX, x = input embeddings, b = k embeddings
        #A = b/x => A = b * x^-1
        local_values = self._extract_local()
        global_values = self._extract_global()
        return local_values, global_values

    def _decode(self):
        ### Input: k space embeddings
        ### Output: input space embeddings
        local_values = self._extract_local()
        global_values = self._extract_global()
        return local_values, global_values

    def _extract_local(self):
        return np.diag(self.embeddings_local)

    def _extract_global(self):
        eigenvalues, eigenvectors = np.linalg.eigh(self.embeddings_global)
        return eigenvalues, eigenvectors

    def _distance(self, other, mode="moments", num_moments=4):
        if mode == "spectrum":            
            return float(torch.linalg.norm(self.spectrum() - other.spectrum()))
        return float(torch.linalg.norm(self.moments(num_moments) - other.moments(num_moments)))

    @property
    def eigenvalues(self):
        if self._eigenvalues is None:
            H = torch.as_tensor(self.embeddings_global, dtype=torch.float64)
            self._eigenvalues = torch.linalg.eigvalsh(H)
        return self._eigenvalues

    def spectrum(self):
        return self.eigenvalues

    def moments(self, num_moments=4):
        n = self.eigenvalues.numel()
        m = torch.stack([(self.eigenvalues ** k).sum() / n for k in range(1, num_moments + 1)])
        return torch.sign(m) * torch.log1p(torch.abs(m))

    def distance(self, other, mode="moments", num_moments=4):
        return self._distance(other, mode, num_moments)

    # ── pipeline ─────────────────────────────────────────────────────────────
    @classmethod
    def embed(cls, state, steps=5):
        """Full embedding of a NumPy-engine State: simulate → Hessian → fingerprint."""
        forward, theta0 = cls.to_torch(state, steps)
        hessian = cls.compute_hessian(forward, theta0)
        return cls(hessian, hessian)

    @staticmethod
    def to_torch(state, steps=5):
        """
        Turn a built NumPy-engine `State` into a torch-differentiable forward pass —
        no class clone: we read the State's own operations and operands and run the
        simulation with torch tensors.

        Returns (forward, theta0). forward(theta) injects theta into the leaf
        parameters (stateful initial values + stateless constants), runs `steps` of
        the simulation, and returns the scale-normalised sum of the final stateful
        values. theta0 holds the leaves' current values.
        """
        statefuls = state.stateful_parameters
        constants = [s for s in state.stateless_parameters if s.operation is None]
        leaves = list(statefuls) + constants

        def base(parameter):
            element = parameter.initial_value if hasattr(parameter, "initial_value") else parameter.value
            return float(np.ravel(element.value)[0])

        scales = [max(abs(base(s)), 1.0) for s in statefuls]
        theta0 = torch.tensor([base(leaf) for leaf in leaves], requires_grad=True)

        def evaluate(parameter, value):
            operands = [TorchElement(value[op.name]) if getattr(op, "name", None) in value else TorchElement(op)
                        for op in parameter.operands]
            return TorchElement.tensor(parameter.operation(*operands))

        def forward(theta):
            value = {leaf.name: theta[index] for index, leaf in enumerate(leaves)}
            for _ in range(steps):
                for stateless in state.stateless_parameters:    # recompute derived 
                    if stateless.operation is not None:
                        value[stateless.name] = evaluate(stateless, value)
                for stateful in statefuls:                      # accumulate increment 
                    if stateful.operation is not None:
                        value[stateful.name] = value[stateful.name] + evaluate(stateful, value)
            return sum(value[s.name] / scale for s, scale in zip(statefuls, scales))

        return forward, theta0

    @staticmethod
    def compute_hessian(forward_fn, theta):
        return torch.autograd.functional.hessian(forward_fn, theta)

    @staticmethod
    def hutchinson_moments(forward_fn, theta, num_moments=4, num_probes=20, seed=0):
        """
        Spectral moments (1/n)·tr(H^k) via Hutchinson with EXACT Hessian-vector
        products from torch (vhp). Cost O(num_probes) backward passes; no Hessian
        materialised. Returns the signed-log descriptor.
        """
        torch.manual_seed(seed)
        n = theta.numel()
        max_power = (num_moments + 1) // 2
        traces = torch.zeros(num_moments)
        for _ in range(num_probes):
            v = torch.randint(0, 2, (n,)).float() * 2 - 1        # Rademacher ±1
            powers = [v]
            for _ in range(max_power):
                _, hv = torch.autograd.functional.vhp(forward_fn, theta, powers[-1])
                powers.append(hv)                                # H^p v  (H symmetric)
            for k in range(1, num_moments + 1):
                traces[k - 1] += powers[k // 2] @ powers[k - k // 2]
        moments = (traces / num_probes) / n
        return torch.sign(moments) * torch.log1p(torch.abs(moments))


# if __name__ == "__main__":
#     import os
#     import sys

#     sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..")))
#     from backend.engine import Stateful, Stateless, State

#     # tiny exponential model: dpop = g·pop
#     g = Stateless("g", operation=None, operands=[0.1])
#     pop = Stateful("pop", value=100.0)
#     pop.operation = lambda gv, pv: gv * pv
#     pop.operands = [g, pop]
#     state = State([pop], [g], dimensionality=1)

#     embedding = KEmbeddings.embed(state)
#     print("spectrum:", embedding.spectrum().numpy().round(3))
#     print("moments :", embedding.moments().numpy().round(3))
