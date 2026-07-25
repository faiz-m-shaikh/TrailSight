from trailsight_pipeline.places import add_fame, plain

BRIDALVEIL = {
    "name": "Bridalveil Fall", "kind": "waterfall", "latitude": 37.7167, "longitude": -119.6465,
    "description": "waterfall in Yosemite National Park", "editions": 16,
}  # fmt: skip


def test_spelling_differences_are_the_same_name() -> None:
    assert plain("Bridalveil Falls") == plain("Bridalveil Fall")
    assert plain("Grande Cascade d'Hérouval") == "grande cascade d herouval"


def test_a_known_place_becomes_more_famous() -> None:
    row = ["Bridalveil Falls", "", "California", "waterfall", 37.72, -119.65, 2]
    assert add_fame([row], [BRIDALVEIL]) == [[*row[:6], 24]]


def test_a_namesake_far_away_stays_unknown() -> None:
    michigan = ["Bridalveil Falls", "", "Michigan", "waterfall", 46.55, -86.46, 1]
    rows = add_fame([michigan], [BRIDALVEIL])
    assert [row[6] for row in rows] == [1, 24]
    assert rows[1][2] == "waterfall in Yosemite National Park"
