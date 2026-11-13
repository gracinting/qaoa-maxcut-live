"""Phase 2: the `qaoa run` and `qaoa sweep` commands."""

import json
from pathlib import Path

import pytest

from qaoa.cli import main, parse_seeds


def test_run_writes_file_and_prints_timing(tmp_path: Path, capsys: pytest.CaptureFixture) -> None:
    out = tmp_path / "runs" / "wan-12-p2-s7.json"
    argv = ["run", "--kind", "wan", "--n", "12", "--p", "2", "--steps", "20"]
    argv += ["--init", "random", "--seed", "7", "--out", str(out)]
    assert main(argv) == 0
    doc = json.loads(out.read_text())
    assert doc["meta"]["run_id"] == "wan-12-p2-s7"
    assert len(doc["frames"]) == 21
    printed = capsys.readouterr().out
    assert "wan-12-p2-s7" in printed
    assert " s" in printed  # wall time in seconds


def test_sweep_prints_one_line_per_seed(capsys: pytest.CaptureFixture) -> None:
    argv = ["sweep", "--kind", "ring", "--n", "6", "--p", "1", "--seeds", "0-2", "--steps", "30"]
    assert main(argv) == 0
    rows = [line.split() for line in capsys.readouterr().out.splitlines()]
    data = [r for r in rows if r and r[0].isdigit()]
    assert [r[0] for r in data] == ["0", "1", "2"]
    for _, start, final, _cross in data:
        assert 0 < float(start) <= 1 and 0 < float(final) <= 1


@pytest.mark.parametrize(
    ("text", "seeds"),
    [("0-3", [0, 1, 2, 3]), ("7", [7]), ("1,4,9", [1, 4, 9]), ("0-1,5", [0, 1, 5])],
)
def test_parse_seeds(text: str, seeds: list[int]) -> None:
    assert parse_seeds(text) == seeds


def test_limits_enforced(capsys: pytest.CaptureFixture) -> None:
    with pytest.raises(SystemExit):
        main(["run", "--kind", "ring", "--n", "17", "--p", "2", "--out", "x.json"])
    with pytest.raises(SystemExit):
        main(["run", "--kind", "ring", "--n", "8", "--p", "5", "--out", "x.json"])


def test_landscape_adds_the_surface_to_a_run_file(
    tmp_path: Path, capsys: pytest.CaptureFixture
) -> None:
    out = tmp_path / "ring-8-p1-s3.json"
    run_args = ["run", "--kind", "ring", "--n", "8", "--p", "1", "--steps", "5", "--seed", "3"]
    assert main([*run_args, "--out", str(out)]) == 0
    capsys.readouterr()
    assert main(["landscape", str(out), "--size", "24"]) == 0
    surface = json.loads(out.read_text())["meta"]["landscape"]
    assert len(surface["cost"]) == 24 and len(surface["cost"][0]) == 24
    printed = capsys.readouterr().out
    assert "24 x 24" in printed and "ring-8-p1-s3" in printed


def test_landscape_refuses_a_deeper_run(tmp_path: Path, capsys: pytest.CaptureFixture) -> None:
    out = tmp_path / "run.json"
    assert (
        main(["run", "--kind", "ring", "--n", "8", "--p", "2", "--steps", "3", "--out", str(out)])
        == 0
    )
    assert main(["landscape", str(out)]) == 2
    assert "p = 1" in capsys.readouterr().err
