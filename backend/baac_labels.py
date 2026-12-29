"""Official BAAC (Bulletin d'Analyse des Accidents Corporels) codebooks and labels."""

GRAV_LABELS = {
    1: "Uninjured",
    2: "Killed",
    3: "Hospitalized injured",
    4: "Slightly injured",
}

GRAV_LABELS_FR = {
    1: "Indemne",
    2: "Tué",
    3: "Blessé hospitalisé",
    4: "Blessé léger",
}

CATU_LABELS = {
    1: "Driver",
    2: "Passenger",
    3: "Pedestrian",
}

SEXE_LABELS = {
    1: "Male",
    2: "Female",
}

LUM_LABELS = {
    1: "Full daylight",
    2: "Twilight or dawn",
    3: "Night without street lighting",
    4: "Night with street lighting off",
    5: "Night with street lighting on",
}

AGG_LABELS = {
    1: "Outside built-up area",
    2: "Inside built-up area",
}

INT_LABELS = {
    1: "Outside intersection",
    2: "X-intersection",
    3: "T-intersection",
    4: "Y-intersection",
    5: "Multi-branch intersection (>4)",
    6: "Roundabout",
    7: "Square / Plaza",
    8: "Level crossing",
    9: "Other intersection",
}

ATM_LABELS = {
    1: "Normal",
    2: "Light rain",
    3: "Heavy rain",
    4: "Snow / Hail",
    5: "Fog / Smoke",
    6: "Strong wind / Storm",
    7: "Dazzling weather",
    8: "Overcast",
    9: "Other",
}

COL_LABELS = {
    1: "Two vehicles - head-on",
    2: "Two vehicles - rear-end",
    3: "Two vehicles - side impact",
    4: "Three+ vehicles - chain collision",
    5: "Three+ vehicles - multiple collisions",
    6: "Other collision",
    7: "No collision",
}

CATR_LABELS = {
    1: "Motorway",
    2: "National road",
    3: "Departmental road",
    4: "Municipal road",
    5: "Off public network",
    6: "Public parking lot",
    7: "Urban metropolitan road",
    9: "Other",
}

SURF_LABELS = {
    1: "Normal",
    2: "Wet",
    3: "Puddles",
    4: "Flooded",
    5: "Snowy",
    6: "Mud",
    7: "Icy",
    8: "Oily / Greasy",
    9: "Other",
}

CATV_LABELS = {
    0: "Undeterminable",
    1: "Bicycle",
    2: "Moped (<50cc)",
    3: "Quadricycle (no license)",
    7: "Passenger car",
    10: "Light commercial vehicle",
    13: "Heavy truck (3.5t–7.5t)",
    14: "Heavy truck (>7.5t)",
    15: "Truck + trailer",
    16: "Road tractor alone",
    17: "Road tractor + semi-trailer",
    20: "Special engine",
    21: "Agricultural tractor",
    30: "Scooter <50cc",
    31: "Motorcycle (50cc–125cc)",
    32: "Scooter (50cc–125cc)",
    33: "Motorcycle (>125cc)",
    34: "Scooter (>125cc)",
    35: "Light quad",
    36: "Heavy quad",
    37: "Bus",
    38: "Coach",
    39: "Train",
    40: "Tramway",
    41: "3-wheeler <=50cc",
    42: "3-wheeler 50cc–125cc",
    43: "3-wheeler >125cc",
    50: "Motorized personal mobility (EDPm)",
    60: "Non-motorized personal mobility",
    80: "E-bike (VAE)",
    99: "Other vehicle",
}

TRAJET_LABELS = {
    0: "Not specified",
    1: "Home–Work",
    2: "Home–School",
    3: "Shopping / Errands",
    4: "Professional use",
    5: "Leisure / Promenade",
    9: "Other",
}

SECU_LABELS = {
    0: "No safety equipment",
    1: "Seatbelt",
    2: "Helmet",
    3: "Child restraint",
    4: "Reflective vest",
    5: "Airbag (2/3-wheeler)",
    6: "Gloves (2/3-wheeler)",
    7: "Gloves + Airbag",
    8: "Not determinable",
    9: "Other",
}

WEEKDAY_LABELS = {
    0: "Monday",
    1: "Tuesday",
    2: "Wednesday",
    3: "Thursday",
    4: "Friday",
    5: "Saturday",
    6: "Sunday",
}

MONTH_LABELS = {
    1: "January",
    2: "February",
    3: "March",
    4: "April",
    5: "May",
    6: "June",
    7: "July",
    8: "August",
    9: "September",
    10: "October",
    11: "November",
    12: "December",
}
