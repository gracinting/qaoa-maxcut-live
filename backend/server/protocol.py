"""Wire protocol v1: pydantic models for every message (Phase 3).

`docs/PROTOCOL.md`, `frontend/src/transport/protocol.gen.ts` and the replay fixtures
are generated from this module by `python -m server.codegen` (`make types`). The
docstrings and field descriptions below are the text of that documentation, so
write them for a reader of the protocol, not of this file.
"""

import json
from typing import Annotated, Any, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError, model_validator

from qaoa.graphs import MAX_NODES
from qaoa.graphs import GraphKind as _GraphKind
from qaoa.optimize import MAX_STEPS
from qaoa.qaoa import MAX_LAYERS

PROTOCOL_VERSION = 1

#: WebSocket subprotocols. A client that offers `qaoa.v1.msgpack` gets every server
#: message as a binary msgpack frame; otherwise messages are JSON text.
SUBPROTOCOL_JSON = "qaoa.v1.json"
SUBPROTOCOL_MSGPACK = "qaoa.v1.msgpack"

#: The contract's limits. `/health` serves them and the generated TypeScript exports them.
LIMITS: dict[str, dict[str, int]] = {
    "n": {"min": 4, "max": MAX_NODES, "default": 12},
    "p": {"min": 1, "max": MAX_LAYERS, "default": 2},
    "steps": {"min": 0, "max": MAX_STEPS, "default": 200},
    "steps_per_s": {"min": 1, "max": 60, "default": 12},
    "top_k": {"min": 1, "max": 32, "default": 8},
}

ERROR_CODES: dict[str, str] = {
    "bad_request": "The message is not valid protocol v1, or it makes no sense right now "
    "(for example `pause` with no run in progress). Nothing changed.",
    "limit_exceeded": "A value is outside the limits table. Nothing changed.",
    "already_running": "`start` arrived while a run was running or paused. That run continues.",
    "internal": "The server failed while computing. The run, if any, is over.",
}

type GraphKind = _GraphKind
type ErrorCode = Literal["bad_request", "limit_exceeded", "already_running", "internal"]

_NodeIndex = Annotated[int, Field(ge=0, le=MAX_NODES - 1)]
type Edge = Annotated[
    tuple[_NodeIndex, _NodeIndex, Annotated[float, Field(gt=0)]],
    Field(
        description="An undirected edge between nodes i and j with weight w.",
        json_schema_extra={"x-labels": ["i", "j", "w"]},
    ),
]
type TopEntry = Annotated[
    tuple[str, float, float],
    Field(
        description="A basis bitstring (node 0 first), its probability, and its cut value.",
        json_schema_extra={"x-labels": ["bits", "prob", "cut"]},
    ),
]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ---------------------------------------------------------------- shared shapes


class GraphSpec(_Model):
    """Which graph to cut. Give either `kind` with `n`, or explicit `edges`."""

    kind: GraphKind | None = Field(None, description="A built-in generator.")
    n: int | None = Field(
        None,
        ge=LIMITS["n"]["min"],
        le=LIMITS["n"]["max"],
        description="Node count. Required with `kind`; inferred from `edges` when omitted.",
    )
    seed: int = Field(0, description="Seeds the generator and the edge weights.")
    weighted: bool = Field(False, description="Draw integer weights 1 to 3 instead of 1.")
    edges: list[Edge] | None = Field(
        None,
        min_length=1,
        max_length=MAX_NODES * (MAX_NODES - 1) // 2,
        description='An explicit graph; `hello.graph.kind` is then "custom".',
    )

    @model_validator(mode="after")
    def _one_source(self) -> Self:
        if (self.kind is None) == (self.edges is None):
            raise ValueError("give either `kind` (with `n`) or `edges`, not both and not neither")
        if self.edges is None:
            if self.n is None:
                raise ValueError("`n` is required with `kind`")
            return self
        pairs = [(min(i, j), max(i, j)) for i, j, _ in self.edges]
        if any(i == j for i, j in pairs):
            raise ValueError("an edge cannot join a node to itself")
        if len(set(pairs)) != len(pairs):
            raise ValueError("the same edge is listed twice")
        needed = max(j for _, j in pairs) + 1
        if self.n is not None and self.n < needed:
            raise ValueError(f"`n` is {self.n} but the edges use node {needed - 1}")
        return self


class OptimizerSpec(_Model):
    """The classical optimizer. The same object comes back in `hello` and in run files."""

    name: Literal["adam", "gd", "spsa"] = Field(
        description="Adam or plain gradient ascent on exact gradients, or SPSA, which "
        "estimates a gradient from two costs measured on 1,024 sampled bitstrings each."
    )
    lr: float = Field(gt=0, le=1, description="Learning rate.")
    steps: int = Field(
        ge=LIMITS["steps"]["min"],
        le=LIMITS["steps"]["max"],
        description="Parameter updates. A run has steps + 1 frames.",
    )
    init: Literal["random", "tqa"] = Field(
        description="`random` starts tangled; `tqa` starts on an annealing schedule."
    )
    seed: int = Field(description="Seeds the `random` initial angles.")


class RunGraph(_Model):
    """A concrete graph. `cut_prob` in every frame follows this edge order."""

    kind: str
    n: int
    seed: int
    edges: list[Edge]


class Landscape(_Model):
    """The cost of a one-layer run over all of its two angles, on an evenly spaced grid."""

    gamma: tuple[float, float] = Field(description="First and last gamma of the grid.")
    beta: tuple[float, float] = Field(description="First and last beta of the grid.")
    cost: list[list[float]] = Field(
        description="`cost[i][j]` is ⟨C⟩ at the i-th gamma and the j-th beta."
    )


class Frame(_Model):
    """One optimizer step: the parameters and every observable the page draws."""

    step: int = Field(description="0 for the initial parameters, then one per update.")
    gamma: list[float] = Field(description="Cost angles, one per layer, radians.")
    beta: list[float] = Field(description="Mixer angles, one per layer, radians.")
    cost: float = Field(description="The expected cut, ⟨C⟩.")
    ratio: float = Field(description="`cost / c_max`, the approximation ratio.")
    p_opt: float = Field(description="Total probability on the optimal bitstrings.")
    grad_norm: float = Field(description="Norm of the gradient at these parameters.")
    z: list[float] = Field(
        description="Each node's side and certainty, -1 to 1: +1 is firmly partition A, -1 "
        "firmly B, 0 undecided. It is the leading mode of ⟨Z_i Z_j⟩ (⟨Z_i⟩ itself is always "
        "0 by symmetry), so its overall sign is a convention, fixed within a run."
    )
    cut_prob: list[float] = Field(description="Probability each edge is cut, in edge order.")
    top: list[TopEntry] = Field(description="The most probable bitstrings, most probable first.")


class Best(_Model):
    """The best cut among the last frame's `top` bitstrings (ties go to the more probable)."""

    bits: str
    cut: float
    ratio: float = Field(description="`cut / c_max`.")


# ------------------------------------------------------------- client to server


class StartMessage(_Model):
    """Begin a run. Answered with `hello`, then frame 0 at once, then one frame per step."""

    v: Literal[1]
    type: Literal["start"]
    graph: GraphSpec
    p: int = Field(ge=LIMITS["p"]["min"], le=LIMITS["p"]["max"], description="QAOA layers.")
    optimizer: OptimizerSpec
    steps_per_s: float = Field(
        ge=LIMITS["steps_per_s"]["min"],
        le=LIMITS["steps_per_s"]["max"],
        description="Pacing. Frames are never dropped to keep up.",
    )
    top_k: int = Field(
        LIMITS["top_k"]["default"],
        ge=LIMITS["top_k"]["min"],
        le=LIMITS["top_k"]["max"],
        description="How many bitstrings each frame's `top` carries.",
    )
    record: bool = Field(
        False,
        description="Also write the run to a file on the server; `done.recorded` says where.",
    )


class PauseMessage(_Model):
    """Hold the run. No frame is sent until `resume`. A no-op when already paused."""

    v: Literal[1]
    type: Literal["pause"]


class ResumeMessage(_Model):
    """Continue a paused run from the next step. A no-op when already running."""

    v: Literal[1]
    type: Literal["resume"]


class StopMessage(_Model):
    """End the run now. Answered with `done` carrying the last step that was sent."""

    v: Literal[1]
    type: Literal["stop"]


class SetSpeedMessage(_Model):
    """Change the pacing. Takes effect at once, even in the middle of a slow interval."""

    v: Literal[1]
    type: Literal["set_speed"]
    steps_per_s: float = Field(ge=LIMITS["steps_per_s"]["min"], le=LIMITS["steps_per_s"]["max"])


class PingMessage(_Model):
    """Keep-alive. Answered with `pong`. Browsers cannot send WebSocket control pings."""

    v: Literal[1]
    type: Literal["ping"]


type ClientMessage = Annotated[
    StartMessage | PauseMessage | ResumeMessage | StopMessage | SetSpeedMessage | PingMessage,
    Field(discriminator="type"),
]


# ------------------------------------------------------------- server to client


class HelloMessage(_Model):
    """Sent once after a valid `start`: the graph, the ground truth and the settings."""

    v: Literal[1]
    type: Literal["hello"]
    run_id: str = Field(description="`<kind>-<n>-p<p>-s<optimizer seed>`.")
    graph: RunGraph
    p: int
    optimizer: OptimizerSpec
    c_max: float = Field(description="The maximum cut, found by brute force.")
    n_optimal: int = Field(description="How many bitstrings reach `c_max`.")
    optimal: list[str] = Field(description="Those bitstrings, at most 16 of them.")
    landscape: Landscape | None = Field(
        None,
        description="Replay only: the cost surface of a one-layer recording that has one.",
    )


class FrameMessage(Frame):
    """Sent once per optimizer step, step 0 included. Exactly a run-file frame."""

    v: Literal[1]
    type: Literal["frame"]


class DoneMessage(_Model):
    """Sent after the final frame, or after `stop`. The socket then accepts a new `start`."""

    v: Literal[1]
    type: Literal["done"]
    step: int = Field(description="The last step that was sent.")
    best: Best
    wall_ms: int = Field(description="Time from `start` to here, pauses included.")
    recorded: str | None = Field(
        None,
        description="With `record`: the path of the run file on this server, under `/runs/`.",
    )


class ErrorMessage(_Model):
    """An invalid or untimely request. The socket stays open."""

    v: Literal[1]
    type: Literal["error"]
    code: ErrorCode
    message: str = Field(description="For a person. Do not parse it.")


class PongMessage(_Model):
    """The answer to `ping`."""

    v: Literal[1]
    type: Literal["pong"]


type ServerMessage = Annotated[
    HelloMessage | FrameMessage | DoneMessage | ErrorMessage | PongMessage,
    Field(discriminator="type"),
]


# ------------------------------------------------------------ run file and HTTP


class RunFileMeta(_Model):
    """A run file's header: `hello` without the envelope, plus when and how long."""

    run_id: str
    created: str = Field(description="UTC, ISO 8601.")
    graph: RunGraph
    p: int
    optimizer: OptimizerSpec
    c_max: float
    n_optimal: int
    optimal: list[str]
    wall_ms: int
    landscape: Landscape | None = Field(
        None, description="Added by `qaoa landscape` to a one-layer run."
    )


class RunFile(_Model):
    """A recorded run, `public/runs/<run_id>.json`. Replay turns it back into messages."""

    version: Literal[1]
    meta: RunFileMeta
    frames: list[Frame]


class LimitRange(_Model):
    """One row of the limits table."""

    min: int
    max: int
    default: int


class Limits(_Model):
    """The limits table, as served by `/health`."""

    n: LimitRange
    p: LimitRange
    steps: LimitRange
    steps_per_s: LimitRange
    top_k: LimitRange


class Health(_Model):
    """`GET /health`."""

    status: Literal["ok"]
    version: str = Field(description="The server package version.")
    protocol: Literal[1]
    limits: Limits


class RunSummary(_Model):
    """One recorded run the server can serve."""

    run_id: str
    url: str = Field(description="Path of the run file on this server.")
    kind: str
    n: int
    p: int
    steps: int
    init: Literal["random", "tqa"]
    created: str


class RunList(_Model):
    """`GET /runs`."""

    runs: list[RunSummary]


# ------------------------------------------------------------------- parsing


class ProtocolError(Exception):
    """A request the server answers with an `error` message."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


_CLIENT: TypeAdapter[Any] = TypeAdapter(ClientMessage)

_RANGE = frozenset({"greater_than", "greater_than_equal", "less_than", "less_than_equal"})
# field path (list indices dropped) -> the error types that mean "over a contract limit"
_LIMITS_BY_FIELD: dict[tuple[str, ...], frozenset[str]] = {
    ("graph", "n"): _RANGE,
    ("graph", "edges"): frozenset({"too_long", "less_than_equal"}),  # count, node index
    ("p",): _RANGE,
    ("optimizer", "steps"): _RANGE,
    ("steps_per_s",): _RANGE,
    ("top_k",): _RANGE,
}


def parse_client_message(raw: str | bytes) -> Any:
    """Validate one client message, or raise ProtocolError with the code to answer with."""
    try:
        data = json.loads(raw)
    except ValueError as err:  # JSONDecodeError and UnicodeDecodeError
        raise ProtocolError("bad_request", "the message is not valid JSON") from err
    if not isinstance(data, dict):
        raise ProtocolError("bad_request", "the message must be a JSON object")
    if data.get("v") != PROTOCOL_VERSION or isinstance(data.get("v"), bool):
        raise ProtocolError(
            "bad_request",
            f'unsupported protocol version {data.get("v")!r}; send "v": {PROTOCOL_VERSION}',
        )
    try:
        return _CLIENT.validate_json(raw, strict=True)
    except ValidationError as err:
        errors = err.errors(include_url=False, include_input=False)
        over_limit = [e for e in errors if _is_limit(e)]
        code = "limit_exceeded" if over_limit else "bad_request"
        raise ProtocolError(code, _describe((over_limit or errors)[0])) from err


def _is_limit(error: Any) -> bool:
    field = tuple(part for part in error["loc"][1:] if isinstance(part, str))
    return error["type"] in _LIMITS_BY_FIELD.get(field, ())


def _describe(error: Any) -> str:
    where = ".".join(str(part) for part in error["loc"][1:])  # loc[0] is the message type
    return f"{where}: {error['msg']}" if where else str(error["msg"])
