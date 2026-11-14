"""FR-3 / FR-9: report whether inference meets the confidence threshold and flag it when not."""

import pytest

from app.analysis import BELOW_THRESHOLD, MALIGNANT_FINDING, analysis_flags, analysis_stages, build_analysis, meets_threshold
from app.catalog import Catalog


@pytest.mark.parametrize(
    "confidence, threshold, expected",
    [
        (0.95, 0.90, True),
        (0.90, 0.90, True),  # boundary counts as meeting the target
        (0.8999999, 0.90, True),  # float noise must not flip the result
        (0.8999, 0.90, False),
        (0.10, 0.90, False),
        (0.0, 0.0, True),
        (1.0, 1.0, True),
    ],
)
def test_meets_threshold(confidence, threshold, expected):
    assert meets_threshold(confidence, threshold) is expected


@pytest.mark.parametrize("threshold", [-0.1, 1.5])
def test_threshold_must_be_a_probability(threshold):
    with pytest.raises(ValueError):
        meets_threshold(0.5, threshold)


def test_flags():
    assert analysis_flags(0.95, 0.9, top_malignant=False) == []
    assert analysis_flags(0.95, 0.9, top_malignant=True) == [MALIGNANT_FINDING]
    assert analysis_flags(0.5, 0.9, top_malignant=True) == [BELOW_THRESHOLD, MALIGNANT_FINDING]


def test_build_analysis_marks_low_confidence_sample(data_dir):
    catalog = Catalog(data_dir)
    low = build_analysis(catalog, catalog.get("s03"))
    assert low.meets_threshold is False
    assert BELOW_THRESHOLD in low.flags
    assert low.top_label == "Pre-B ALL"

    high = build_analysis(catalog, catalog.get("s01"))
    assert high.meets_threshold is True
    assert BELOW_THRESHOLD not in high.flags


def test_probabilities_are_ranked_and_sum_to_one(data_dir):
    catalog = Catalog(data_dir)
    a = build_analysis(catalog, catalog.get("s01"))
    probs = [p.probability for p in a.probabilities]
    assert probs == sorted(probs, reverse=True)
    assert sum(probs) == pytest.approx(1.0)
    assert a.malignant_probability == pytest.approx(0.98 + 2 * (0.02 / 3))


def test_stream_stages_progress_monotonically(data_dir):
    catalog = Catalog(data_dir)
    stages = analysis_stages(catalog, catalog.get("s01"))
    progress = [s.progress for s in stages]
    assert progress == sorted(progress)
    assert 0 < progress[0] and progress[-1] < 1
    assert "16×12" in stages[0].detail
