"""Neige Pyrénées : récupère les données, calcule la reco, écrit data/latest.json et data/grid.json.

Lancé par GitHub Actions plusieurs fois par jour (voir .github/workflows/update.yml).
Aucune dépendance : Python 3.10+ standard uniquement.
Règle : on n'invente jamais de valeur. Une donnée absente reste None (affichée « non dispo »).
"""
import json
import os
import re
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone
try:
    from zoneinfo import ZoneInfo
    TZ = ZoneInfo("Europe/Paris")
except Exception:  # noqa: BLE001  (Windows sans tzdata : heure d'Europe calculée à la main)
    def _last_sunday(y, m):
        d = datetime(y, m + 1, 1) - timedelta(days=1) if m < 12 else datetime(y, 12, 31)
        return d - timedelta(days=(d.weekday() + 1) % 7)

    class _Paris(timezone.__base__):
        def utcoffset(self, dt):
            y = dt.year
            ete = _last_sunday(y, 3).replace(hour=1) <= dt.replace(tzinfo=None) < _last_sunday(y, 10).replace(hour=1)
            return timedelta(hours=2 if ete else 1)

        def dst(self, dt):
            return timedelta(0)

        def tzname(self, dt):
            return "Europe/Paris"

        def fromutc(self, dt):
            return dt + self.utcoffset(dt)
    TZ = _Paris()

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
UA = "NeigePyrenees/1.0 (application personnelle)"
OM = "https://api.open-meteo.com/v1/forecast"

# Grille sur toutes les Pyrénées (pas de 0,1° ≈ 8-11 km)
LON0, LON1, LAT0, LAT1, STEP = -1.9, 3.3, 42.1, 43.3, 0.1
DAYS = 8  # J à J+7
PAUSE_S = 12

# Seuils de la reco (modifiables). Aucune échelle officielle n'existe pour « bon enneigement » ;
# repère courant : ~30 cm au sol pour skier sans toucher le sol en bas.
SEUIL_HAUT_CM = 60
SEUIL_BAS_CM = 30
NETTEMENT_MIEUX_CM = 30
SOUPE_PLUIE_HAUT_MM = 1.0
SOUPE_PLUIE_BAS_MM = 3.0
SOUPE_ISO_MARGE_M = 200  # isotherme 0 °C > sommet + 200 m ET température positive au sommet
SOUPE_TMAX_HAUT_C = 2.0  # ou plus de +2 °C au sommet : neige qui transforme partout

JOURS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def get_json(url, tries=4):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=90) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:  # noqa: BLE001
            log(f"  échec ({i+1}/{tries}) : {e}")
            # 429 = trop de requêtes par minute : on attend que le quota se libère
            time.sleep(65 if "429" in str(e) else 5 * (i + 1))
    raise RuntimeError("source injoignable : " + url[:120])


def now_iso():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def load(name):
    p = os.path.join(DATA, name)
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    return None


def save(name, obj):
    p = os.path.join(DATA, name)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, p)


def rnd(v, n=0):
    if v is None:
        return None
    return round(v, n) if n else int(round(v))


def vals(seq):
    return [x for x in seq if x is not None]


# ---------------------------------------------------------------- Open-Meteo

def om_batch(lats, lons, elevs, hourly, extra=""):
    q = (f"{OM}?latitude={','.join(f'{x:.3f}' for x in lats)}"
         f"&longitude={','.join(f'{x:.3f}' for x in lons)}"
         f"&hourly={hourly}&timezone=Europe%2FParis&forecast_days={DAYS}{extra}")
    if elevs:
        q += "&elevation=" + ",".join(str(e) for e in elevs)
    res = get_json(q)
    time.sleep(PAUSE_S)  # quota gratuit Open-Meteo : on espace les requêtes
    return res if isinstance(res, list) else [res]


def daily_from_hourly(h, day_list):
    """Agrège les séries horaires par jour (heure locale)."""
    t = h["time"]
    out = []
    for d in day_list:
        idx = [i for i, ts in enumerate(t) if ts.startswith(d)]
        day_idx = [i for i in idx if 8 <= int(t[i][11:13]) <= 17]

        def pick(k, ii):
            return vals([h[k][i] for i in ii]) if k in h else []

        sd = h.get("snow_depth", [None] * len(t))
        noon = next((i for i in idx if t[i][11:13] == "12"), None)
        sf, rn, tt = pick("snowfall", idx), pick("rain", idx), pick("temperature_2m", idx)
        fl, ws, wg = pick("freezing_level_height", day_idx), pick("wind_speed_10m", idx), pick("wind_gusts_10m", idx)
        out.append({
            "date": d,
            "neige_cm": rnd(sd[noon] * 100) if noon is not None and sd[noon] is not None else None,
            "chute_cm": rnd(sum(sf), 1) if sf else None,
            "pluie_mm": rnd(sum(rn), 1) if rn else None,
            "tmin": rnd(min(tt), 1) if tt else None,
            "tmax": rnd(max(tt), 1) if tt else None,
            "iso0_m": int(round(max(fl), -1)) if fl else None,
            "vent_kmh": rnd(max(ws)) if ws else None,
            "rafale_kmh": rnd(max(wg)) if wg else None,
        })
    return out


def sum_next(h, key, hours, now_local):
    t = h["time"]
    stamp = now_local.strftime("%Y-%m-%dT%H:00")
    start = next((i for i, ts in enumerate(t) if ts >= stamp), None)
    if start is None or key not in h:
        return None
    seg = vals(h[key][start:start + hours])
    if len(seg) < hours * 0.9:
        return None
    return rnd(sum(seg), 1)


def fetch_stations(stations, now_local):
    days = [(now_local + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(-2, DAYS)]
    pts = []
    for s in stations:
        pts.append((s, "bas", s["alt_bas"]))
        pts.append((s, "haut", s["alt_haut"]))
    hourly = "temperature_2m,rain,snowfall,snow_depth,freezing_level_height,wind_speed_10m,wind_gusts_10m"
    out = {}
    for i in range(0, len(pts), 30):
        chunk = pts[i:i + 30]
        res = om_batch([p[0]["lat"] for p in chunk], [p[0]["lon"] for p in chunk],
                       [p[2] for p in chunk], hourly, "&past_days=2")
        for (s, niveau, _), r in zip(chunk, res):
            h = r["hourly"]
            o = out.setdefault(s["id"], {})
            o[niveau] = {
                "jours": daily_from_hourly(h, days),
                "neige_24h_cm": sum_next(h, "snowfall", 24, now_local),
                "neige_72h_cm": sum_next(h, "snowfall", 72, now_local),
                "neige_7j_cm": sum_next(h, "snowfall", 168, now_local),
            }
    return out


def fetch_grid(now_local):
    nx = int(round((LON1 - LON0) / STEP)) + 1
    ny = int(round((LAT1 - LAT0) / STEP)) + 1
    lats, lons = [], []
    for j in range(ny):
        for i in range(nx):
            lats.append(LAT1 - j * STEP)  # ligne 0 = nord
            lons.append(LON0 + i * STEP)
    days = [(now_local + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(DAYS)]
    depth = [[None] * (nx * ny) for _ in days]
    fall = [[None] * (nx * ny) for _ in days]
    iso = [[None] * (nx * ny) for _ in days]
    elev = [None] * (nx * ny)
    B = 50
    for k in range(0, len(lats), B):
        log(f"  grille {k}/{len(lats)}")
        res = om_batch(lats[k:k + B], lons[k:k + B], None, "snow_depth,snowfall,freezing_level_height")
        for n, r in enumerate(res):
            idx = k + n
            elev[idx] = rnd(r.get("elevation"))
            for d, dd in enumerate(daily_from_hourly(r["hourly"], days)):
                depth[d][idx] = dd["neige_cm"]
                fall[d][idx] = dd["chute_cm"]
                iso[d][idx] = dd["iso0_m"]
    return {
        "source": "Open-Meteo (modèle « best match », neige modélisée)",
        "maj": now_iso(),
        "bbox": [LON0, LAT0, LON1, LAT1], "nx": nx, "ny": ny, "pas": STEP,
        "jours": days, "altitude_m": elev,
        "neige_cm": depth, "chute_cm": fall, "iso0_m": iso,
    }


def fetch_satellite_date():
    url = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/WMTSCapabilities.xml"
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=120) as r:
        x = r.read().decode("utf-8")
    out = {}
    for name in ["VIIRS_NOAA20_NDSI_Snow_Cover", "MODIS_Terra_NDSI_Snow_Cover"]:
        i = x.find(f"<ows:Identifier>{name}</ows:Identifier>")
        m = re.search(r"<Default>([0-9-]+)</Default>", x[i:i + 8000]) if i >= 0 else None
        if m:
            d = datetime.strptime(m.group(1), "%Y-%m-%d") - timedelta(days=1)  # veille = passage complet
            out[name] = d.strftime("%Y-%m-%d")
    return out


# ---------------------------------------------------------------- Reco

def jour_fr(d):
    dt = datetime.strptime(d, "%Y-%m-%d")
    return f"{JOURS[dt.weekday()]} {dt.day}"


def eval_station(s, f, d):
    """Indicateurs d'une station pour le jour d'index d (0 = aujourd'hui)."""
    bas, haut = f["bas"]["jours"][d + 2], f["haut"]["jours"][d + 2]
    prev = [f["haut"]["jours"][d + 2 - k]["chute_cm"] for k in (1, 2)]
    pluie_h, pluie_b = haut["pluie_mm"] or 0, bas["pluie_mm"] or 0
    iso = haut["iso0_m"]
    raisons = []
    if pluie_h >= SOUPE_PLUIE_HAUT_MM:
        raisons.append(f"pluie en haut ({pluie_h:g} mm)")
    elif pluie_b >= SOUPE_PLUIE_BAS_MM:
        raisons.append(f"pluie en bas ({pluie_b:g} mm)")
    tmax_h = haut["tmax"]
    # L'isotherme seul trompe par anticyclone (inversion : air doux en altitude, froid sur les pentes) :
    # on exige aussi une température positive au sommet.
    if tmax_h is not None and tmax_h >= SOUPE_TMAX_HAUT_C:
        raisons.append(f"{tmax_h:+g} °C au sommet")
    elif iso is not None and iso > s["alt_haut"] + SOUPE_ISO_MARGE_M and tmax_h is not None and tmax_h > 0:
        raisons.append(f"isotherme 0 °C vers {iso} m")
    nh, nb = haut["neige_cm"], bas["neige_cm"]
    return {
        "neige_haut": nh, "neige_bas": nb,
        "bon": nh is not None and nb is not None and nh >= SEUIL_HAUT_CM and nb >= SEUIL_BAS_CM,
        "soupe": bool(raisons), "raisons_soupe": raisons,
        "fraiche_48h": int(round(sum(vals(prev)))) if vals(prev) else 0,
        "chute_jour": haut["chute_cm"] or 0,
        "rafale": haut["rafale_kmh"] or 0,
    }


def score(e):
    sc = min(e["neige_haut"] or 0, 150) / 10 + 1.5 * min(e["fraiche_48h"], 40)
    if e["soupe"]:
        sc -= 10
    if e["rafale"] > 70:
        sc -= 6
    if e["chute_jour"] > 15:
        sc -= 3  # jour de tempête : peu de visibilité
    return sc


def dist_km(a, b):
    """Distance à vol d'oiseau (km) entre deux stations. Ce n'est pas un temps de route."""
    import math
    la1, lo1, la2, lo2 = map(math.radians, (a["lat"], a["lon"], b["lat"], b["lon"]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return int(round(2 * 6371 * math.asin(math.sqrt(h))))


def reco(stations, fc):
    by = {s["id"]: s for s in stations}
    have = lambda i: i in fc  # noqa: E731
    if not all(have(i) for i in ("saint-lary", "piau-engaly")):
        return {"station": None, "texte": "Recommandation non dispo : données météo manquantes."}
    # Toutes les stations dont on a la prévision, pas seulement les 4 principales.
    ev = {}
    for s in stations:
        if have(s["id"]):
            try:
                ev[s["id"]] = eval_station(s, fc[s["id"]], 0)
            except (KeyError, IndexError, TypeError):
                pass  # prévision incomplète : la station est ignorée plutôt que devinée
    sl, pi = ev["saint-lary"], ev["piau-engaly"]
    base = by["saint-lary"]
    km = lambda i: dist_km(base, by[i])  # noqa: E731

    def fmt(e):
        return f"{e['neige_haut'] if e['neige_haut'] is not None else '?'} cm en haut, {e['neige_bas'] if e['neige_bas'] is not None else '?'} cm en bas"

    def a_la(i):  # « à Saint-Lary », « au Grand Tourmalet »
        nom = by[i]["nom"]
        return "au " + nom if nom.startswith("Grand ") else "à " + nom

    if sl["bon"] and not sl["soupe"]:
        choix, regle = "saint-lary", "a"
        p1 = f"Saint-Lary a assez de neige ({fmt(sl)}) et aucun redoux n'est annoncé. Pas besoin de bouger."
    else:
        etat_sl = (f"Saint-Lary aura de la neige soupe ({', '.join(sl['raisons_soupe'])})" if sl["soupe"]
                   else f"Saint-Lary manque de neige ({fmt(sl)})")
        autres = {k: v for k, v in ev.items() if k not in ("saint-lary", "piau-engaly")}
        ref = pi if (pi["neige_haut"] or 0) >= (sl["neige_haut"] or 0) else sl
        nettement = {k: v for k, v in autres.items()
                     if not v["soupe"] and (v["neige_haut"] or 0) >= (ref["neige_haut"] or 0) + NETTEMENT_MIEUX_CM}
        meilleur_autre = max(nettement, key=lambda k: score(nettement[k])) if nettement else None
        if meilleur_autre and (pi["soupe"] or not pi["bon"]):
            choix, regle = meilleur_autre, "c"
            p1 = (f"{etat_sl} et Piau ne fait pas beaucoup mieux. {by[choix]['nom']} a nettement plus de neige "
                  f"({fmt(nettement[choix])}), à {km(choix)} km à vol d'oiseau de Saint-Lary.")
        elif not pi["soupe"] and ((pi["neige_haut"] or 0) > (sl["neige_haut"] or 0) or sl["soupe"] or pi["bon"]):
            choix, regle = "piau-engaly", "b"
            p1 = f"{etat_sl}. Piau-Engaly, plus haut et à {km('piau-engaly')} km à vol d'oiseau, a de meilleures conditions ({fmt(pi)})."
        else:
            choix = max(ev, key=lambda k: score(ev[k]))
            regle = "d"
            p1 = (f"{etat_sl}, et aucune station des Pyrénées ne fait vraiment mieux. Le moins mauvais choix est "
                  f"{by[choix]['nom']} ({fmt(ev[choix])}).")

    # Meilleur créneau J..J+6, toutes stations confondues
    best = None
    for d in range(0, 7):
        for i in ev:
            try:
                e = eval_station(by[i], fc[i], d)
            except (KeyError, IndexError, TypeError):
                continue
            sc = score(e)
            if best is None or sc > best[0] + 0.5:
                best = (sc, d, i, e)
    _, d, i, e = best
    date = fc[i]["haut"]["jours"][d + 2]["date"]
    quand = "aujourd'hui" if d == 0 else ("demain" if d == 1 else jour_fr(date))
    details = []
    if e["fraiche_48h"] >= 5:
        details.append(f"avec environ {e['fraiche_48h']:g} cm tombés les deux jours d'avant")
    if not e["soupe"]:
        details.append("sans redoux annoncé")
    if e["chute_jour"] > 15:
        details.append("mais avec de fortes chutes ce jour-là")
    loin = f" ({km(i)} km à vol d'oiseau)" if i not in ("saint-lary",) else ""
    p2 = (f"Sur les 7 prochains jours et toutes stations confondues, le meilleur créneau est {quand} {a_la(i)}{loin}"
          + (", " + " et ".join(details) if details else "") + ".")

    # Classement du jour de toutes les stations (affiché sur l'accueil)
    classement = sorted(
        ({"id": k, "score": round(score(v), 1), "neige_haut": v["neige_haut"], "neige_bas": v["neige_bas"],
          "bon": v["bon"], "soupe": v["soupe"], "fraiche_48h": v["fraiche_48h"], "km": km(k)}
         for k, v in ev.items()),
        key=lambda x: -x["score"])
    return {
        "station": choix, "regle": regle, "texte": p1 + " " + p2,
        "fenetre": {"date": date, "station": i},
        "classement": classement,
        "nb_stations": len(ev),
        "avertissement": "Calcul fait sur la neige modélisée. L'ouverture réelle des pistes n'est pas vérifiée, faute de bulletin officiel accessible.",
    }


# ---------------------------------------------------------------- main

def main():
    os.makedirs(DATA, exist_ok=True)
    cfg = load("stations.json")
    stations = cfg["stations"]
    now_local = datetime.now(TZ)
    prev = load("latest.json") or {}
    sources = prev.get("sources", {})

    log("Stations…")
    try:
        fc = fetch_stations(stations, now_local)
        sources["meteo_stations"] = {"nom": "Open-Meteo (best match)", "maj": now_iso(), "ok": True}
    except Exception as e:  # noqa: BLE001
        log("ERREUR stations", e)
        fc = prev.get("previsions", {})
        sources.setdefault("meteo_stations", {})["ok"] = False

    log("Grille…")
    do_grid = os.environ.get("SKIP_GRID") != "1"
    if do_grid:
        try:
            save("grid.json", fetch_grid(now_local))
            sources["grille"] = {"nom": "Open-Meteo (grille 0,1°)", "maj": now_iso(), "ok": True}
        except Exception as e:  # noqa: BLE001
            log("ERREUR grille", e)
            sources.setdefault("grille", {})["ok"] = False

    log("Satellite…")
    sat = prev.get("satellite")
    try:
        sat = {"dates": fetch_satellite_date(), "maj": now_iso()}
        sources["satellite"] = {"nom": "NASA GIBS (VIIRS / MODIS)", "maj": now_iso(), "ok": True}
    except Exception as e:  # noqa: BLE001
        log("ERREUR satellite", e)
        sources.setdefault("satellite", {})["ok"] = False

    sources["etat_stations"] = {"nom": "Bulletins officiels des stations", "maj": None, "ok": None,
                                "note": "Pas récupéré automatiquement. Chaque fiche station a un lien vers le site officiel."}

    out = {
        "maj": now_iso(),
        "seuils": {"haut_cm": SEUIL_HAUT_CM, "bas_cm": SEUIL_BAS_CM, "nettement_mieux_cm": NETTEMENT_MIEUX_CM,
                   "soupe_pluie_haut_mm": SOUPE_PLUIE_HAUT_MM, "soupe_pluie_bas_mm": SOUPE_PLUIE_BAS_MM,
                   "soupe_iso_marge_m": SOUPE_ISO_MARGE_M, "soupe_tmax_haut_c": SOUPE_TMAX_HAUT_C},
        "sources": sources,
        "stations": stations,
        "previsions": fc,
        "reco": reco(stations, fc) if fc else {"station": None, "texte": "Recommandation non dispo."},
        "satellite": sat,
    }
    save("latest.json", out)
    log("OK", out["reco"]["texte"])


if __name__ == "__main__":
    main()
