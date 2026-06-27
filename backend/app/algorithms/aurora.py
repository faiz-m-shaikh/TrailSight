"""Aurora viewing potential.

Index = activity x sky clarity x darkness x moonlight, scaled to 0-100. The factors multiply
because each one can prevent a sighting on its own: a strong storm behind solid cloud, or in
daylight, is still not visible.

Activity comes from one of two sources:
- NOAA's OVATION grid, for hours close to its validity time. It covers about 30-90 minutes
  ahead. Aurora can be seen low on the horizon from several hundred kilometres away, so
  nearby poleward cells also count, at reduced strength.
- Forecast Kp against the location's geomagnetic latitude, for later hours. This is a coarse
  climatological relation with an uncertainty of a few degrees of latitude.

Limitations: no substorm timing, no local light pollution or terrain horizon, and a dipole
approximation for geomagnetic latitude.
"""

import math
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from app.algorithms.astronomy import Darkness, classify_darkness
from app.algorithms.scoring import interpolate
from app.schemas.aurora import AuroraAssessment, AuroraHour, KpReading, OvationGrid

# Geomagnetic (centred dipole) north pole, IGRF-14 for 2025.
DIPOLE_POLE_LAT = 80.8
DIPOLE_POLE_LON = -72.8

OVATION_USEFUL_FOR = timedelta(minutes=90)
OVATION_SEARCH_DEGREES = 6

KP_PERIOD = timedelta(hours=3)

# The oval's equatorward edge sits near 66.5 degrees at Kp 0 and moves about 2 degrees per
# Kp unit. Aurora there can be seen on the horizon from roughly 5 degrees further away.
OVAL_EDGE_AT_KP0 = 66.5
OVAL_DEGREES_PER_KP = 2.0
HORIZON_REACH_DEGREES = 5.0

OVATION_CURVE = [(0, 0.0), (5, 0.15), (15, 0.4), (30, 0.65), (50, 0.85), (80, 1.0)]
KP_MARGIN_CURVE = [(-5, 0.0), (-2, 0.15), (0, 0.45), (3, 0.75), (7, 1.0)]
# A quiet oval overhead is often too faint to notice, so activity also scales with Kp.
KP_BRIGHTNESS_CURVE = [(0, 0.25), (2, 0.5), (4, 0.85), (6, 1.0)]
CLOUD_CURVE = [(10, 1.0), (30, 0.8), (60, 0.4), (85, 0.12), (100, 0.03)]
DARKNESS_CURVE = [(-18, 1.0), (-12, 0.85), (-9, 0.45), (-6, 0.1), (-3, 0.0)]
MAX_MOONLIGHT_PENALTY = 0.2


@dataclass(frozen=True)
class SkyHour:
    time: datetime
    solar_elevation_deg: float
    moon_elevation_deg: float
    moon_illumination: float
    cloud_cover_pct: float | None


def geomagnetic_latitude(lat: float, lon: float) -> float:
    phi, pole = math.radians(lat), math.radians(DIPOLE_POLE_LAT)
    d_lon = math.radians(lon - DIPOLE_POLE_LON)
    sine = math.sin(phi) * math.sin(pole) + math.cos(phi) * math.cos(pole) * math.cos(d_lon)
    return math.degrees(math.asin(max(-1.0, min(1.0, sine))))


def kp_needed_for_horizon(geomagnetic_lat: float) -> float:
    """Kp at which aurora may be visible low on the horizon. Above 9 means effectively never."""
    reach = OVAL_EDGE_AT_KP0 - HORIZON_REACH_DEGREES
    return max(0.0, (reach - abs(geomagnetic_lat)) / OVAL_DEGREES_PER_KP)


def activity_from_ovation(grid: OvationGrid, lat: float, lon: float) -> float:
    poleward = 1 if lat >= 0 else -1
    best = 0.0
    for step in range(OVATION_SEARCH_DEGREES + 1):
        cell_lat = lat + poleward * step
        if abs(cell_lat) > 90:
            break
        attenuation = 1 - step / (OVATION_SEARCH_DEGREES + 2)
        best = max(best, interpolate(grid.at(cell_lat, lon), OVATION_CURVE) * attenuation)
    return best


def activity_from_kp(kp: float, geomagnetic_lat: float) -> float:
    oval_edge = OVAL_EDGE_AT_KP0 - OVAL_DEGREES_PER_KP * kp
    reach = interpolate(abs(geomagnetic_lat) - oval_edge, KP_MARGIN_CURVE)
    return reach * interpolate(kp, KP_BRIGHTNESS_CURVE)


def kp_at(series: Sequence[KpReading], moment: datetime) -> float | None:
    """Each Kp value covers the three hours starting at its timestamp."""
    return next((r.kp for r in series if r.time <= moment < r.time + KP_PERIOD), None)


def assess_aurora(
    lat: float,
    lon: float,
    sky: Sequence[SkyHour],
    kp_series: Sequence[KpReading],
    ovation: OvationGrid | None,
) -> AuroraAssessment:
    """Score each hour and summarise the best one. `sky` should span the coming night."""
    geomagnetic_lat = geomagnetic_latitude(lat, lon)
    scored = (_score_hour(h, lat, lon, geomagnetic_lat, kp_series, ovation) for h in sky)
    hours = [h for h in scored if h is not None]
    best = max(hours, key=lambda h: h.index, default=None)
    if best is None:
        return AuroraAssessment(
            index=0,
            level="Unavailable",
            best_time=None,
            explanation=["No geomagnetic forecast covers this period."],
            hours=[],
        )
    return AuroraAssessment(
        index=best.index,
        level=_level(best.index),
        best_time=best.time if best.index > 0 else None,
        explanation=_explain(best, geomagnetic_lat),
        hours=hours,
    )


def _score_hour(
    sky: SkyHour,
    lat: float,
    lon: float,
    geomagnetic_lat: float,
    kp_series: Sequence[KpReading],
    ovation: OvationGrid | None,
) -> AuroraHour | None:
    kp = kp_at(kp_series, sky.time)
    if ovation and abs(sky.time - ovation.valid_at) <= OVATION_USEFUL_FOR:
        activity, basis = activity_from_ovation(ovation, lat, lon), "ovation"
    elif kp is not None:
        activity, basis = activity_from_kp(kp, geomagnetic_lat), "kp"
    else:
        return None

    # Unknown cloud is treated as average rather than clear, and the explanation says so.
    clarity = 0.5
    if sky.cloud_cover_pct is not None:
        clarity = interpolate(sky.cloud_cover_pct, CLOUD_CURVE)
    darkness = interpolate(sky.solar_elevation_deg, DARKNESS_CURVE)
    moon_up = max(0.0, math.sin(math.radians(sky.moon_elevation_deg)))
    moonlight = 1 - MAX_MOONLIGHT_PENALTY * sky.moon_illumination * moon_up
    return AuroraHour(
        time=sky.time,
        index=round(100 * activity * clarity * darkness * moonlight),
        activity=round(activity, 3),
        activity_basis=basis,
        darkness=classify_darkness(sky.solar_elevation_deg),
        solar_elevation_deg=round(sky.solar_elevation_deg, 1),
        moon_elevation_deg=round(sky.moon_elevation_deg, 1),
        cloud_cover_pct=sky.cloud_cover_pct,
        kp=kp,
    )


def _level(index: int) -> str:
    if index >= 60:
        return "High"
    if index >= 35:
        return "Good"
    if index >= 15:
        return "Moderate"
    if index >= 5:
        return "Low"
    return "Very low"


def _explain(best: AuroraHour, geomagnetic_lat: float) -> list[str]:
    source = (
        "NOAA's short-term OVATION forecast"
        if best.activity_basis == "ovation"
        else f"a forecast Kp of {best.kp:.1f}"
    )
    if best.activity >= 0.6:
        notes = [f"Geomagnetic conditions are favourable for this latitude, based on {source}."]
    elif best.activity >= 0.25:
        notes = [f"Geomagnetic activity is borderline for this latitude, based on {source}."]
    else:
        notes = [
            f"Geomagnetic activity is low for geomagnetic latitude "
            f"{abs(geomagnetic_lat):.0f}°, based on {source}."
        ]

    cloud = best.cloud_cover_pct
    if cloud is None:
        notes.append("Cloud cover is unknown for this hour, so an average sky is assumed.")
    elif cloud >= 70:
        notes.append(f"Forecast cloud cover of {cloud:.0f}% is likely to block the view.")
    elif cloud >= 30:
        notes.append(f"Forecast cloud cover of {cloud:.0f}% may partly block the view.")
    else:
        notes.append(f"Skies are forecast to be mostly clear ({cloud:.0f}% cloud).")

    if best.darkness is Darkness.NIGHT:
        notes.append("The sky will be fully dark.")
    elif best.darkness in (Darkness.DAYLIGHT, Darkness.CIVIL_TWILIGHT):
        notes.append("The sky does not get dark enough during this period.")
    else:
        notes.append("Some twilight remains at the best time, which hides faint aurora.")
    return notes
