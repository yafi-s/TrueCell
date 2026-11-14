"""The seeded scenario gives every demo screen something to show."""

from datetime import datetime, timezone

from app.catalog import Catalog
from app.seed import seed
from app.store import DemoStore


def test_seed_covers_each_workflow_state(data_dir):
    store = DemoStore(Catalog(data_dir))
    seed(store, now=datetime(2026, 11, 14, tzinfo=timezone.utc))
    blood = [c for c in store.cases.values() if c.specimen == "blood"]
    tissue = [c for c in store.cases.values() if c.specimen == "tissue"]
    assert sorted(c.status for c in blood) == ["awaiting_review", "finalized", "finalized", "in_review"]
    # The tiny fixture has one malignant tissue sample, so tissue seeds a signed case and a flagged one.
    assert sorted(c.status for c in tissue) == ["finalized", "in_review"]
    assert all(c.patient_id in {"P-003", "P-005"} for c in tissue)

    flagged = next(c for c in blood if c.status == "in_review")
    assert flagged.analysis is not None and flagged.analysis.meets_threshold is False

    finals = [c for c in store.cases.values() if c.review]
    assert {c.review.final_malignant for c in finals} == {True, False}
    assert all(c.review.reviewer_id == "u-park" for c in finals)


def test_seed_timestamps_are_ordered(data_dir):
    store = DemoStore(Catalog(data_dir))
    now = datetime(2026, 11, 14, tzinfo=timezone.utc)
    seed(store, now=now)
    for case in store.cases.values():
        assert case.created_at <= case.updated_at <= now
        if case.analysis:
            assert case.analysis.completed_at >= case.created_at
