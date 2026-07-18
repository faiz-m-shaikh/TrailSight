import json

import numpy as np

from trailsight_pipeline.trust.dataset import START, Samples, hourly_observations
from trailsight_pipeline.trust.train import (
    CONTRACT_PATH,
    HELD_OUT_STATIONS,
    MODEL_PATH,
    RainModel,
    fit_rain,
    rain_features,
    reliability,
    split,
)


def make_samples(stations: list[str], days: int) -> Samples:
    time = np.datetime64(START) + np.arange(days * 8) * np.timedelta64(3, "h")
    count = len(time) * len(stations)
    numbers = np.random.default_rng(1).uniform(0, 5, (8, count))
    names = [n for n in Samples.__dataclass_fields__ if n not in {"station", "time"}]
    values = dict(zip(names, np.vstack([numbers, numbers[:1]]), strict=True))
    return Samples(
        station=np.repeat(stations, len(time)), time=np.tile(time, len(stations)), **values
    )


def test_split_never_mixes_a_week_or_a_station() -> None:
    samples = make_samples(["AVL", "FLG"], 200)
    parts = split(samples)
    groups = np.stack(list(vars(parts).values()))
    assert groups.sum(axis=0).max() == 1
    assert "AVL" in HELD_OUT_STATIONS
    assert set(samples.station[parts.train]) == {"FLG"}
    train_days = np.unique(samples.time[parts.train].astype("datetime64[D]"))
    test_days = np.unique(samples.time[parts.new_weeks].astype("datetime64[D]"))
    gaps = np.abs(train_days[:, None] - test_days[None, :]).min()
    assert gaps > np.timedelta64(1, "D")


def test_reports_belong_to_the_hour_that_is_ending() -> None:
    text = f"station,valid,lon,lat,tmpc,p01i\nX,{START} 00:54,0,0,5.0,0.10\nX,{START} 01:54,0,0,,\n"
    temperature, rain = hourly_observations(text, 4)
    assert temperature[1] == 5.0
    assert rain[1] == 2.54
    assert np.isnan(temperature[2]) and np.isnan(rain[2])


def test_exported_weights_equal_the_scaled_regression() -> None:
    generator = np.random.default_rng(0)
    features = generator.normal(3, 2, (4000, 3))
    wet = generator.random(4000) < 1 / (1 + np.exp(-(features @ [1.0, -0.5, 0.0] - 1)))
    model = fit_rain(features, wet)
    assert np.allclose(model.coefficients, [1.0, -0.5, 0.0], atol=0.12)


def test_reliability_of_a_perfect_forecaster() -> None:
    chance = np.random.default_rng(0).uniform(0, 1, 50_000)
    wet = np.random.default_rng(1).random(50_000) < chance
    for row in reliability(chance, wet):
        assert abs(row["predicted"] - row["observed"]) < 0.03


def test_published_model_matches_its_contract() -> None:
    exported = json.loads(MODEL_PATH.read_text())
    model = RainModel(exported["rain"]["intercept"], np.array(exported["rain"]["coefficients"]))
    cases = json.loads(CONTRACT_PATH.read_text())
    column = lambda name: np.array([case[name] for case in cases])  # noqa: E731
    unused = np.zeros(len(cases))
    samples = Samples(
        station=np.full(len(cases), "X"), time=np.full(len(cases), np.datetime64(START)),
        lead_days=column("leadDays"), rain_mm=column("rain"),
        rain_before_mm=column("rainBefore"), rain_after_mm=column("rainAfter"),
        humidity_pct=column("humidity"), cloud_pct=column("cloud"),
        temperature_c=column("temperature"), observed_temperature_c=unused, observed_rain_mm=unused,
    )  # fmt: skip
    assert np.allclose(model.predict(rain_features(samples)), column("expected"), atol=1e-4)
