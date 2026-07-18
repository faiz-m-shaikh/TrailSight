"""Train and evaluate the forecast trust model, then export it for the browser.

    python -m trailsight_pipeline.trust.train

Rain: logistic regression turns the forecast amount, its neighbours in time, humidity, cloud,
temperature and lead time into a calibrated chance of measurable rain in a three-hour block.
Temperature: the 10th and 90th percentile of past errors for each lead time.

Boosted trees were tried for both. For rain they were only about one percent better on stations
and weeks neither had seen, so the smaller model ships: 18 numbers that can be read and checked.
"""

import itertools
import json
import logging
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss
from sklearn.preprocessing import StandardScaler

from trailsight_pipeline.trust.dataset import (
    BLOCK_HOURS,
    END,
    LEAD_DAYS,
    START,
    STATIONS,
    WET_MM,
    Samples,
    load_samples,
)

logger = logging.getLogger(__name__)

ROOT = Path(__file__).parents[3]
MODEL_PATH = ROOT / "frontend" / "src" / "core" / "trust-model.json"
CONTRACT_PATH = ROOT / "contracts" / "trust.json"
CARD_PATH = ROOT / "docs" / "model-card.md"

MODEL_VERSION = 1
MAX_LEAD_DAYS = 6
# These gauges report rain less than half as often as the same-day forecast. They are known to
# miss snow or not to report at all, and would teach the model that it never rains.
UNRELIABLE_GAUGES = ("MMH", "TRK", "SUN")
# Spread over climates from the Pacific coast to the Appalachians.
HELD_OUT_STATIONS = ("CLM", "ASE", "CNY", "GPI", "SLK", "AVL")
# Every fifth week is held out, so the test covers all seasons.
CYCLE_DAYS, TEST_DAYS, PURGE_DAYS = 35, (14, 21), 1
CONTRACT_CASES = 40

Array = NDArray[np.float64]
Mask = NDArray[np.bool_]


@dataclass(frozen=True)
class Split:
    train: Mask
    new_weeks: Mask
    new_stations: Mask
    both_new: Mask


def split(samples: Samples) -> Split:
    """Hold out whole weeks and whole stations.

    Weather persists from day to day, so random rows would leak the answer into training. A day
    on each side of every test week is dropped for the same reason.
    """
    day = ((samples.time - np.datetime64(START)) / np.timedelta64(1, "D")) % CYCLE_DAYS
    first, last = TEST_DAYS
    test_week = (day >= first) & (day < last)
    purged = ~test_week & (day >= first - PURGE_DAYS) & (day < last + PURGE_DAYS)
    held_out = np.isin(samples.station, HELD_OUT_STATIONS)
    return Split(
        train=~test_week & ~purged & ~held_out,
        new_weeks=test_week & ~held_out,
        new_stations=held_out & ~test_week & ~purged,
        both_new=held_out & test_week,
    )


def rain_features(samples: Samples) -> Array:
    """Eight signals, each also scaled by lead time so its influence can fade with distance.

    frontend/src/core/trust.ts builds the same vector. contracts/trust.json checks that it does.
    """
    humidity = samples.humidity_pct / 100
    signals = np.column_stack(
        [
            np.sqrt(samples.rain_mm),
            np.sqrt(samples.rain_before_mm),
            np.sqrt(samples.rain_after_mm),
            samples.rain_mm > 0,
            humidity,
            humidity**2,
            samples.cloud_pct / 100,
            samples.temperature_c / 10,
        ]
    )
    lead = (samples.lead_days / MAX_LEAD_DAYS)[:, None]
    return np.hstack([signals, signals * lead, lead])


def usable_for_rain(samples: Samples) -> Mask:
    inputs = [
        samples.rain_mm,
        samples.rain_before_mm,
        samples.rain_after_mm,
        samples.humidity_pct,
        samples.cloud_pct,
        samples.temperature_c,
        samples.observed_rain_mm,
    ]
    complete = ~np.isnan(np.column_stack(inputs)).any(axis=1)
    return complete & ~np.isin(samples.station, UNRELIABLE_GAUGES)


@dataclass(frozen=True)
class RainModel:
    intercept: float
    coefficients: Array

    def predict(self, features: Array) -> Array:
        result: Array = 1 / (1 + np.exp(-(self.intercept + features @ self.coefficients)))
        return result


def fit_rain(features: Array, wet: Mask) -> RainModel:
    scaler = StandardScaler().fit(features)
    regression = LogisticRegression(max_iter=1000).fit(scaler.transform(features), wet)
    # Fold the scaling into the weights, so the browser does not need it.
    weights = regression.coef_[0] / scaler.scale_
    return RainModel(float(regression.intercept_[0] - weights @ scaler.mean_), weights)


def evaluate_rain(samples: Samples, model: RainModel) -> dict[str, Any]:
    wet = samples.observed_rain_mm >= WET_MM
    parts = split(samples)
    trees = HistGradientBoostingClassifier(
        max_iter=120, max_depth=4, learning_rate=0.1, random_state=0
    ).fit(rain_features(samples)[parts.train], wet[parts.train])
    features = rain_features(samples)
    predictions = {
        "seasonal average": np.full(len(samples), wet[parts.train].mean()),
        "forecast taken as certain": (samples.rain_mm >= WET_MM).astype(float),
        "boosted trees": trees.predict_proba(features)[:, 1],
        "shipped model": model.predict(features),
    }

    def brier(mask: Mask) -> dict[str, float]:
        return {
            name: round(float(brier_score_loss(wet[mask], p[mask])), 4)
            for name, p in predictions.items()
        }

    test = parts.new_weeks | parts.new_stations | parts.both_new
    return {
        "samples": {"train": int(parts.train.sum()), "test": int(test.sum())},
        "brier": {
            "new weeks": brier(parts.new_weeks),
            "new stations": brier(parts.new_stations),
            "both new": brier(parts.both_new),
        },
        "brier_by_lead": {
            str(lead): brier(test & (samples.lead_days == lead)) for lead in LEAD_DAYS
        },
        "reliability": reliability(predictions["shipped model"][test], wet[test]),
    }


def reliability(predicted: Array, wet: Mask) -> list[dict[str, float]]:
    """Of all the times the model said about p, how often did it rain?"""
    edges = np.array([0, 0.05, 0.1, 0.2, 0.3, 0.5, 0.7, 1.0001])
    rows = []
    for low, high in itertools.pairwise(edges):
        inside = (predicted >= low) & (predicted < high)
        rows.append(
            {
                "predicted": round(float(predicted[inside].mean()), 3),
                "observed": round(float(wet[inside].mean()), 3),
                "count": int(inside.sum()),
            }
        )
    return rows


def temperature_ranges(samples: Samples) -> tuple[list[dict[str, float]], float]:
    """Error percentiles by lead time, and the share of unseen cases that fall between them."""
    error = samples.observed_temperature_c - samples.temperature_c
    known = ~np.isnan(error)
    parts = split(samples)
    rows, inside, total = [], 0, 0
    for lead in LEAD_DAYS:
        at_lead = known & (samples.lead_days == lead)
        low, high = np.quantile(error[at_lead & parts.train], [0.1, 0.9])
        unseen = error[at_lead & ~parts.train]
        inside += int(((unseen >= low) & (unseen <= high)).sum())
        total += len(unseen)
        rows.append({"leadDays": lead, "low": round(float(low), 2), "high": round(float(high), 2)})
    return rows, inside / total


def contract_cases(samples: Samples, model: RainModel) -> list[dict[str, float]]:
    """Real inputs with the expected output, for the TypeScript implementation to match."""
    chosen = np.random.default_rng(0).choice(len(samples), CONTRACT_CASES, replace=False)
    mask = np.zeros(len(samples), dtype=bool)
    mask[chosen] = True
    # Mostly dry rows would test very little.
    wet_rows = np.flatnonzero(samples.rain_mm > 0.5)[:: max(1, len(samples) // 400)][:20]
    mask[wet_rows] = True
    picked = samples.take(mask)
    names = {
        "rain": picked.rain_mm, "rainBefore": picked.rain_before_mm,
        "rainAfter": picked.rain_after_mm, "humidity": picked.humidity_pct,
        "cloud": picked.cloud_pct, "temperature": picked.temperature_c,
        "leadDays": picked.lead_days, "expected": model.predict(rain_features(picked)),
    }  # fmt: skip
    return [
        {name: round(float(values[i]), 6) for name, values in names.items()}
        for i in range(len(picked))
    ]


def write_card(rain: Mapping[str, Any], ranges: list[dict[str, float]], coverage: float) -> None:
    names = list(rain["brier"]["both new"])
    table = [
        f"| Tested on | {' | '.join(names)} |",
        f"| --- |{' ---: |' * len(names)}",
        *(
            f"| {split_name} | {' | '.join(f'{scores[n]:.4f}' for n in names)} |"
            for split_name, scores in rain["brier"].items()
        ),
    ]
    by_lead = [
        "| Days ahead | Forecast taken as certain | Shipped model | 80% of temperatures within |",
        "| ---: | ---: | ---: | --- |",
        *(
            f"| {lead} | {scores['forecast taken as certain']:.3f} | "
            f"{scores['shipped model']:.3f} | {row['low']:+.1f} to {row['high']:+.1f} °C |"
            for (lead, scores), row in zip(rain["brier_by_lead"].items(), ranges, strict=True)
        ),
    ]
    calibration = [
        "| Model said | It rained | Cases |",
        "| ---: | ---: | ---: |",
        *(
            f"| {r['predicted']:.0%} | {r['observed']:.0%} | {r['count']:,} |"
            for r in rain["reliability"]
        ),
    ]
    both = rain["brier"]["both new"]
    gain = 1 - both["shipped model"] / both["forecast taken as certain"]
    newline = "\n"
    CARD_PATH.write_text(f"""# Model card: forecast trust

*Generated by `python -m trailsight_pipeline.trust.train`. Do not edit by hand.*

## What it answers

"The forecast shows rain on Saturday. How likely is that, really?" and "How far off could the
temperature be?"

A forecast gives one number for each hour, with no hint of how reliable it is. This model compares a
year of past forecasts with what weather stations measured, and turns the forecast into odds.

## Data

- **Period:** {START} to {END}
- **Forecasts:** Open-Meteo Previous Runs API, {min(LEAD_DAYS)} to {max(LEAD_DAYS)} days ahead
- **Truth:** {len(STATIONS)} airport weather stations near popular hiking areas in the United States
- **Rain** means at least {WET_MM} mm in {BLOCK_HOURS} hours, the smallest amount the gauges report
- **Left out of the rain model:** {", ".join(UNRELIABLE_GAUGES)}. Their gauges report rain less
  than half as often as the same-day forecast, which points to missed snow or a silent gauge.

## Testing

Weather persists, so testing on random hours would flatter the model. Instead, every fifth week and
six whole stations ({", ".join(HELD_OUT_STATIONS)}) were held out. A day either side of each test
week was dropped. {rain["samples"]["train"]:,} rows were used for training and
{rain["samples"]["test"]:,} for testing.

The Brier score is the mean squared error of the probability. Lower is better.

{newline.join(table)}

On weeks and stations it had never seen, the model's error was **{gain:.0%} lower** than taking the
forecast at face value. Beyond the first day, treating a forecast as certain does worse than quoting
the seasonal average.

{newline.join(by_lead)}

The temperature ranges held {coverage:.0%} of unseen cases, against a target of 80%.

### Is a stated 30% really 30%?

{newline.join(calibration)}

## Why logistic regression

Boosted trees scored slightly better, but the gap nearly disappears on places and weeks neither had
seen. The simpler model has {2 * 8 + 1} weights and an intercept, can be inspected, and needs no
library in the browser.

## Limits

- Stations are at airports, usually in valleys. Summits are wetter, windier and less predictable.
- It is only applied in the United States, where it was tested. Elsewhere the forecast provider's
  own rain chance is shown.
- Snow is hard for gauges to catch, so winter mountain precipitation is probably underestimated.
- It corrects typical errors. It cannot foresee an unusual one, and it is not a safety system.
""")


def main() -> None:
    samples = load_samples()
    rain_samples = samples.take(usable_for_rain(samples))
    parts = split(rain_samples)
    features = rain_features(rain_samples)
    wet = rain_samples.observed_rain_mm >= WET_MM
    model = fit_rain(features[parts.train], wet[parts.train])
    metrics = evaluate_rain(rain_samples, model)
    ranges, coverage = temperature_ranges(samples)

    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    exported = {
        "version": MODEL_VERSION,
        "trainedOn": {"from": str(START), "to": str(END), "stations": len(STATIONS)},
        "blockHours": BLOCK_HOURS,
        "maxLeadDays": MAX_LEAD_DAYS,
        "rain": {
            "intercept": round(model.intercept, 6),
            "coefficients": [round(float(c), 6) for c in model.coefficients],
        },
        "temperature": ranges,
        "reliability": metrics["reliability"],
        "brier": metrics["brier"]["both new"],
    }
    MODEL_PATH.write_text(json.dumps(exported, indent=2) + "\n")
    # The contract uses the rounded weights, as the browser does.
    shipped = RainModel(
        exported["rain"]["intercept"],
        np.array(exported["rain"]["coefficients"]),
    )
    CONTRACT_PATH.parent.mkdir(exist_ok=True)
    CONTRACT_PATH.write_text(json.dumps(contract_cases(rain_samples, shipped), indent=1) + "\n")
    write_card(metrics, ranges, coverage)
    logger.info(json.dumps(metrics["brier"], indent=1))


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    main()
