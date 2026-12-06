#!/usr/bin/env python3
"""Compatibility shim forwarding to canonical pc-agent/rdp_scaler.py."""

import importlib.util
import os

_IMPL_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "pc-agent", "rdp_scaler.py")


def _load_impl():
    spec = importlib.util.spec_from_file_location("_novanas_rdp_scaler_impl", _IMPL_PATH)
    if spec is None or spec.loader is None:
        raise ImportError(f"Cannot load canonical rdp_scaler implementation at {_IMPL_PATH}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_impl = _load_impl()
for _name, _val in vars(_impl).items():
    if _name not in ("__name__", "__file__", "__spec__", "__package__", "__loader__", "__cached__"):
        globals()[_name] = _val


if __name__ == "__main__":
    _impl.main()
