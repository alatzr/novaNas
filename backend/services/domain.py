"""Thin lazy service facades wrapping existing top-level NovaNAS domain modules.

Keeps all top-level domain `.py` files untouched and importable while providing
a clean service layer inside `novanas/backend/services/`.
"""

import importlib
import sys
from functools import lru_cache

from ..core.config import BASE_DIR

if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

DOMAIN_MODULES = (
    "life_tools",
    "proxy_manager",
    "agent_engine",
    "image_studio",
    "fitness_manager",
    "anime_hub",
    "fun_features",
    "archive_tools",
    "drama_client",
    "ncm_client",
    "media_jobs",
)


@lru_cache(maxsize=32)
def get_module(name: str):
    if BASE_DIR not in sys.path:
        sys.path.insert(0, BASE_DIR)
    return importlib.import_module(name)


def life_tools():
    return get_module("life_tools")


def proxy_manager():
    return get_module("proxy_manager")


def agent_engine():
    return get_module("agent_engine")


def image_studio():
    return get_module("image_studio")


def fitness_manager():
    return get_module("fitness_manager")


def anime_hub():
    return get_module("anime_hub")


def fun_features():
    return get_module("fun_features")


def archive_tools():
    return get_module("archive_tools")


def drama_client():
    return get_module("drama_client")


def ncm_client():
    return get_module("ncm_client")


def media_jobs():
    return get_module("media_jobs")
