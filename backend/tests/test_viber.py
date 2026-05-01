"""Backend tests for Viber Team Generator"""
import os, io, json, pytest, requests
from PIL import Image, ImageDraw, ImageFont

BASE_URL = os.environ.get('REACT_APP_BACKEND_URL', 'https://viber-squad-creator.preview.emergentagent.com').rstrip('/')
API = f"{BASE_URL}/api"

ROSTER = [
    {"name": f"{fn} {ln}", "centralDefense": cd, "wingDefense": wd, "wingStriker": ws, "mid": m, "striker": s}
    for (fn, ln, cd, wd, ws, m, s) in [
        ("John","Petrov",9,6,5,7,4),("Marko","Jovanovic",8,7,5,6,4),("Ivan","Horvat",5,8,9,6,7),
        ("Luka","Modric",4,5,7,9,6),("Ante","Rebic",3,4,8,5,9),("Stipe","Pletikosa",7,8,4,5,3),
        ("Niko","Kovac",8,6,5,7,5),("Zoran","Mamic",6,7,7,6,5),("Davor","Suker",3,4,7,6,9),
        ("Goran","Vlaovic",4,5,8,5,8),("Robert","Prosinecki",5,5,6,9,5),("Slaven","Bilic",9,7,4,5,3),
        ("Igor","Tudor",8,7,5,6,4),("Mario","Stanic",5,6,7,7,6),("Dario","Simic",8,7,4,5,3),
        ("Mark","One",6,6,6,6,6),("Mike","Two",6,6,6,6,6),("Sam","Three",6,6,6,6,6),
        ("Tom","Four",6,6,6,6,6),("Alex","Five",6,6,6,6,6),("Pete","Six",6,6,6,6,6),
        ("Bob","Seven",6,6,6,6,6),("Carl","Eight",6,6,6,6,6),("Dan","Nine",6,6,6,6,6),
        ("Eli","Ten",6,6,6,6,6),("Finn","Eleven",6,6,6,6,6),("Greg","Twelve",6,6,6,6,6),
        ("Hank","Thirteen",6,6,6,6,6),
    ]
]

@pytest.fixture(scope="module")
def imported():
    blob = json.dumps(ROSTER).encode()
    r = requests.post(f"{API}/players/import", files={"file": ("roster.json", blob, "application/json")})
    assert r.status_code == 200
    return r.json()

def test_root():
    r = requests.get(f"{API}/")
    assert r.status_code == 200
    assert "message" in r.json()

def test_import_and_list(imported):
    assert imported["imported"] == len(ROSTER)
    r = requests.get(f"{API}/players")
    assert r.status_code == 200
    data = r.json()
    assert len(data) == len(ROSTER)
    assert all("_id" not in p for p in data)
    assert all("id" in p and "name" in p for p in data)

def test_import_invalid_json():
    r = requests.post(f"{API}/players/import", files={"file": ("bad.json", b"not json", "application/json")})
    assert r.status_code == 400

def test_add_and_delete_player(imported):
    r = requests.post(f"{API}/players", json={"name": "TEST_Temp", "mid": 5})
    assert r.status_code == 200
    pid = r.json()["id"]
    r2 = requests.delete(f"{API}/players/{pid}")
    assert r2.status_code == 200
    r3 = requests.delete(f"{API}/players/{pid}")
    assert r3.status_code == 404

def _make_image(names):
    img = Image.new("RGB", (600, 800), (30, 80, 120))
    d = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 28)
    except Exception:
        font = ImageFont.load_default()
    # add some shapes for visual features
    for i in range(10):
        d.rectangle([10, 10+i*70, 580, 60+i*70], outline=(200,200,200), width=2)
    for i, n in enumerate(names):
        d.text((30, 20 + i*70), n, fill=(255,255,255), font=font)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)
    return buf

def test_screenshot_extract(imported):
    names = ["John Petrov", "Marko J.", "Ivan Horvat", "Luka", "Unknown Guy"]
    img = _make_image(names)
    r = requests.post(f"{API}/screenshots/extract-names",
                      files=[("files", ("v.png", img, "image/png"))], timeout=120)
    assert r.status_code == 200, r.text
    data = r.json()
    assert "extracted_names" in data and "matched" in data and "unmatched" in data
    matched_names = {m["player"]["name"].split()[0].lower() for m in data["matched"]}
    # at least some matches expected
    assert len(data["extracted_names"]) > 0
    print("Extracted:", data["extracted_names"], "Matched:", matched_names)

def test_generate_2_teams(imported):
    r = requests.get(f"{API}/players")
    players = r.json()[:14]
    ids = [p["id"] for p in players]
    r2 = requests.post(f"{API}/teams/generate", json={"attendee_ids": ids, "num_teams": 2})
    assert r2.status_code == 200, r2.text
    teams = r2.json()["teams"]
    assert len(teams) == 2
    for t in teams:
        assert len(t["slots"]["centralDefense"]) == 1
        assert len(t["slots"]["wingDefense"]) == 2
        assert len(t["slots"]["wingStriker"]) == 2
        assert len(t["slots"]["mid"]) == 1
        assert len(t["slots"]["striker"]) == 1
        assert "total_skill" in t
    diff = abs(teams[0]["total_skill"] - teams[1]["total_skill"])
    print(f"Skill diff 2 teams: {diff}")

def test_generate_4_teams(imported):
    r = requests.get(f"{API}/players")
    players = r.json()[:28]
    ids = [p["id"] for p in players]
    r2 = requests.post(f"{API}/teams/generate", json={"attendee_ids": ids, "num_teams": 4})
    assert r2.status_code == 200, r2.text
    teams = r2.json()["teams"]
    assert len(teams) == 4
    for t in teams:
        total = sum(len(t["slots"][k]) for k in t["slots"])
        assert total == 7

def test_generate_with_players_2():
    attendees = [{"id": f"a{i}", "name": f"P{i}", "centralDefense": (i%10), "wingDefense": ((i+1)%10),
                  "wingStriker": ((i+2)%10), "mid": ((i+3)%10), "striker": ((i+4)%10)} for i in range(14)]
    r = requests.post(f"{API}/teams/generate-with-players", json={"attendees": attendees, "num_teams": 2})
    assert r.status_code == 200, r.text
    teams = r.json()["teams"]
    assert len(teams) == 2
    for t in teams:
        assert len(t["slots"]["centralDefense"]) == 1
        assert len(t["slots"]["wingDefense"]) == 2

def test_generate_with_players_4():
    attendees = [{"id": f"a{i}", "name": f"P{i}", "centralDefense": (i%10), "wingDefense": ((i+1)%10),
                  "wingStriker": ((i+2)%10), "mid": ((i+3)%10), "striker": ((i+4)%10)} for i in range(28)]
    r = requests.post(f"{API}/teams/generate-with-players", json={"attendees": attendees, "num_teams": 4})
    assert r.status_code == 200
    assert len(r.json()["teams"]) == 4

def test_generate_invalid_num():
    r = requests.post(f"{API}/teams/generate-with-players",
                      json={"attendees": [], "num_teams": 3})
    assert r.status_code == 400
