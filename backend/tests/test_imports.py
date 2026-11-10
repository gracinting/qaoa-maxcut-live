"""Phase 0 smoke test: every backend module in the repository layout imports.

LAYOUT is the module list from the system overview plus `qaoa.observables`,
which the Phase 1 interfaces define. A module that disappears or stops
importing fails here before anything downstream notices.
"""

import importlib
import pkgutil

import pytest

LAYOUT = [
    "qaoa",
    "qaoa.graphs",
    "qaoa.statevector",
    "qaoa.observables",
    "qaoa.qaoa",
    "qaoa.optimize",
    "qaoa.recorder",
    "qaoa.cli",
    "server",
    "server.app",
    "server.session",
    "server.protocol",
]


@pytest.mark.parametrize("name", LAYOUT)
def test_layout_module_imports(name: str) -> None:
    importlib.import_module(name)


@pytest.mark.parametrize("package", ["qaoa", "server"])
def test_every_discovered_module_imports(package: str) -> None:
    """Modules added later, outside LAYOUT, must import too."""
    pkg = importlib.import_module(package)
    for info in pkgutil.walk_packages(pkg.__path__, prefix=f"{package}."):
        importlib.import_module(info.name)
