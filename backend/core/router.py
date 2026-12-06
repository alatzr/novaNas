"""Pure-stdlib declarative HTTP Router supporting exact, prefix, regex routes & middleware."""

import re
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Tuple


@dataclass
class Route:
    method: str
    pattern: str
    handler: Callable
    match_type: str = "exact"  # "exact" | "prefix" | "regex"
    auth: str = "session"      # "session" | "public" | "custom"
    wan_guard: bool = False
    name: str = ""
    _regex: Optional[re.Pattern] = field(default=None, repr=False)

    def __post_init__(self):
        self.method = self.method.upper()
        if not self.name:
            self.name = getattr(self.handler, "__name__", str(self.handler))
        if self.match_type == "regex" and self._regex is None:
            self._regex = re.compile(self.pattern)


class Router:
    """Declarative router with O(1) exact dispatch, ordered prefix/regex fallback, and middleware."""

    def __init__(self, prefix: str = ""):
        self.prefix = prefix.rstrip("/")
        self._exact: Dict[Tuple[str, str], Route] = {}
        self._dynamic: List[Route] = []
        self._all_routes: List[Route] = []
        self._middlewares: List[Callable] = []

    def use(self, middleware: Callable) -> Callable:
        """Register middleware: fn(ctx, next_fn) -> None."""
        self._middlewares.append(middleware)
        return middleware

    def _full_pattern(self, pattern: str, match_type: str) -> str:
        if not self.prefix or match_type == "regex":
            return pattern
        return f"{self.prefix}{pattern}"

    def add_route(
        self,
        method: str,
        pattern: str,
        handler: Callable,
        *,
        match_type: str = "exact",
        auth: str = "session",
        wan_guard: bool = False,
        name: str = "",
    ) -> Route:
        full_pat = self._full_pattern(pattern, match_type)
        route = Route(
            method=method.upper(),
            pattern=full_pat,
            handler=handler,
            match_type=match_type,
            auth=auth,
            wan_guard=wan_guard,
            name=name,
        )
        self._all_routes.append(route)
        if match_type == "exact":
            self._exact[(route.method, route.pattern)] = route
        else:
            self._dynamic.append(route)
        return route

    def route(
        self,
        methods,
        pattern: str,
        *,
        match_type: str = "exact",
        auth: str = "session",
        wan_guard: bool = False,
        name: str = "",
    ):
        if isinstance(methods, str):
            methods = (methods,)

        def decorator(fn: Callable) -> Callable:
            for m in methods:
                self.add_route(
                    m,
                    pattern,
                    fn,
                    match_type=match_type,
                    auth=auth,
                    wan_guard=wan_guard,
                    name=name,
                )
            return fn

        return decorator

    def get(self, pattern: str, **kwargs):
        return self.route("GET", pattern, **kwargs)

    def post(self, pattern: str, **kwargs):
        return self.route("POST", pattern, **kwargs)

    def put(self, pattern: str, **kwargs):
        return self.route("PUT", pattern, **kwargs)

    def delete(self, pattern: str, **kwargs):
        return self.route("DELETE", pattern, **kwargs)

    def options(self, pattern: str, **kwargs):
        return self.route("OPTIONS", pattern, **kwargs)

    def get_prefix(self, prefix: str, **kwargs):
        return self.route("GET", prefix, match_type="prefix", **kwargs)

    def post_prefix(self, prefix: str, **kwargs):
        return self.route("POST", prefix, match_type="prefix", **kwargs)

    def get_regex(self, pattern: str, **kwargs):
        return self.route("GET", pattern, match_type="regex", **kwargs)

    def post_regex(self, pattern: str, **kwargs):
        return self.route("POST", pattern, match_type="regex", **kwargs)

    def include_router(self, other: "Router") -> None:
        for mw in other._middlewares:
            self._middlewares.append(mw)
        for r in other._all_routes:
            self.add_route(
                r.method,
                r.pattern,
                r.handler,
                match_type=r.match_type,
                auth=r.auth,
                wan_guard=r.wan_guard,
                name=r.name,
            )

    def match(self, method: str, path: str) -> Tuple[Optional[Route], Dict[str, Any]]:
        m = method.upper()
        if m == "HEAD":
            m = "GET"
        exact = self._exact.get((m, path))
        if exact is not None:
            return exact, {}
        for r in self._dynamic:
            if r.method != m:
                continue
            if r.match_type == "prefix":
                if path.startswith(r.pattern):
                    return r, {"rest": path[len(r.pattern):]}
            elif r.match_type == "regex" and r._regex is not None:
                mo = r._regex.match(path)
                if mo:
                    params = dict(mo.groupdict())
                    params["_groups"] = mo.groups()
                    return r, params
        return None, {}

    def dispatch(self, ctx, fallback: Optional[Callable] = None) -> None:
        route, params = self.match(ctx.method, ctx.path)
        ctx.route = route
        ctx.params = params

        def final_handler(c):
            if c.route is not None:
                if c.route.auth == "session" and not c.handler._is_authenticated():
                    c.handler._send_json({"error": "Unauthorized"}, 401)
                    return
                c.route.handler(c)
                return
            if fallback is not None:
                fallback(c)
                return
            c.handler._send_json({"error": "Not found"}, 404)

        chain = final_handler
        for mw in reversed(self._middlewares):
            prev = chain

            def _make_step(middleware, nxt):
                return lambda c: middleware(c, nxt)

            chain = _make_step(mw, prev)
        chain(ctx)

    @property
    def routes(self) -> List[Route]:
        return list(self._all_routes)

    def describe_routes(self) -> List[Dict[str, Any]]:
        return [
            {
                "method": r.method,
                "pattern": r.pattern,
                "match_type": r.match_type,
                "auth": r.auth,
                "wan_guard": r.wan_guard,
                "name": r.name,
            }
            for r in self._all_routes
        ]
