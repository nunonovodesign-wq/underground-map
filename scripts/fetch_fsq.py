#!/usr/bin/env python3
"""Fonte 3: Foursquare Open Source Places (Hugging Face, precisa de HF_TOKEN). Escreve JSON para o stdout."""
import json
import os
import sys
import urllib.request

import duckdb

DATASET = "foursquare/fsq-os-places"
# Só categorias de música ao vivo e vida noturna (os bares comuns já vêm do OSM e do Overture).
LABEL_RE = "(Music Venue|Rock Club|Jazz and Blues|Jazz Club|Blues|Indie Music|Live Music|Piano Bar|Night ?club|Dance Club)"


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def latest_release(token):
    req = urllib.request.Request(
        f"https://huggingface.co/api/datasets/{DATASET}/tree/main/release",
        headers={"Authorization": f"Bearer {token}"},
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        items = json.loads(r.read().decode("utf-8"))
    dirs = sorted(i["path"] for i in items if i.get("type") == "directory" and "dt=" in i["path"])
    if not dirs:
        raise SystemExit("FSQ: sem pastas release no dataset (acordo de acesso por aceitar?)")
    return dirs[-1]


def main(country):
    token = os.environ.get("HF_TOKEN", "").strip()
    if not token:
        log("FSQ: sem HF_TOKEN, fonte desligada")
        print("[]")
        return
    release = latest_release(token)
    log("FSQ: versão", release)
    con = duckdb.connect()
    con.sql("INSTALL httpfs; LOAD httpfs;")
    con.sql(f"CREATE SECRET hf_secret (TYPE HUGGINGFACE, TOKEN '{token}')")
    try:
        con.sql("SET http_timeout=120000; SET http_retries=6;")
    except Exception:
        pass
    path = f"hf://datasets/{DATASET}/{release}/places/parquet/*.parquet"
    sql = f"""
      SELECT fsq_place_id AS id, name, latitude AS lat, longitude AS lon, address, locality, postcode,
             website, facebook_id, instagram, fsq_category_labels AS labels
      FROM read_parquet('{path}')
      WHERE country = '{country}' AND date_closed IS NULL AND name IS NOT NULL
        AND regexp_matches(array_to_string(fsq_category_labels, ' | '), '{LABEL_RE}')
    """
    cur = con.execute(sql)
    cols = [d[0] for d in cur.description]
    rows = [dict(zip(cols, r)) for r in cur.fetchall()]
    for r in rows:
        r["labels"] = list(r["labels"] or [])
        for k in ("lat", "lon"):
            r[k] = float(r[k])
        if r.get("facebook_id") is not None:
            r["facebook_id"] = str(r["facebook_id"])
    log(f"FSQ: {len(rows)} lugares de música/vida noturna em {country}")
    print(json.dumps(rows, ensure_ascii=False, default=str))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "PT")
