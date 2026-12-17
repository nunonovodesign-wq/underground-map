#!/usr/bin/env python3
"""Fonte 2: Overture Maps (lugares). Escreve JSON para o stdout.

Uso:  python3 scripts/fetch_overture.py PT
Variáveis de ambiente (testes): OVERTURE_PARQUET_GLOB aponta para parquet local.
"""
import json
import os
import sys

import duckdb

# Caixa aproximada por país (Portugal continental e ilhas).
BBOX = {
    "PT": (-31.5, 29.5, -6.0, 42.3),
    "ES": (-18.5, 27.4, 4.5, 43.9),
    "FR": (-5.5, 41.2, 9.8, 51.2),
    "DE": (5.8, 47.2, 15.1, 55.1),
    "GB": (-8.7, 49.8, 1.9, 60.9),
}

# Categorias relevantes. O esquema muda entre versões, por isso usamos símbolos inteiros.
CATEGORY_RE = (
    "(^|_)(bar|pub|night_?club|dance_club|music_venue|live_music|jazz_and_blues|rock_club|"
    "concert_hall|karaoke|lounge|brewery|beer_bar|dive_bar|irish_pub|cocktail_bar|music_and_show)(_|$)"
)


def main(country: str) -> None:
    con = duckdb.connect()
    path = os.environ.get("OVERTURE_PARQUET_GLOB")
    if not path:
        con.sql("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")
        latest = con.sql("SELECT latest FROM 'https://stac.overturemaps.org/catalog.json'").fetchone()[0]
        path = f"s3://overturemaps-us-west-2/release/{latest}/theme=places/type=place/*"
        print(f"Overture: versão {latest}", file=sys.stderr)

    cols = {r[0] for r in con.sql(f"DESCRIBE SELECT * FROM read_parquet('{path}')").fetchall()}
    cat_parts = []
    if "taxonomy" in cols:
        cat_parts.append("taxonomy.primary")
    if "categories" in cols:
        cat_parts.append("categories.primary")
    if "basic_category" in cols:
        cat_parts.append("basic_category")
    if not cat_parts:
        raise SystemExit("Overture: sem coluna de categorias reconhecida")
    cat = "COALESCE(" + ", ".join(cat_parts) + ")"
    status = "operating_status" if "operating_status" in cols else "NULL"
    websites = "websites" if "websites" in cols else "NULL"
    socials = "socials" if "socials" in cols else "NULL"
    addresses = "addresses" if "addresses" in cols else "NULL"
    conf = "confidence" if "confidence" in cols else "NULL"

    xmin, ymin, xmax, ymax = BBOX[country]
    sql = f"""
    SELECT
      id,
      names.primary AS name,
      {cat} AS category,
      (bbox.xmin + bbox.xmax) / 2 AS lon,
      (bbox.ymin + bbox.ymax) / 2 AS lat,
      {conf} AS confidence,
      {status} AS operating_status,
      {websites} AS websites,
      {socials} AS socials,
      list_extract({addresses}, 1) AS address
    FROM read_parquet('{path}')
    WHERE bbox.xmin BETWEEN {xmin} AND {xmax}
      AND bbox.ymin BETWEEN {ymin} AND {ymax}
      AND names.primary IS NOT NULL
      AND regexp_matches(lower(COALESCE({cat}, '')), '{CATEGORY_RE}')
    """
    rows = con.sql(sql).fetchall()
    names = ["id", "name", "category", "lon", "lat", "confidence", "operating_status", "websites", "socials", "address"]
    out = []
    for r in rows:
        d = dict(zip(names, r))
        addr = d.get("address") or {}
        if addr.get("country") and addr["country"] != country:
            continue
        out.append(d)
    json.dump(out, sys.stdout, ensure_ascii=False, default=str)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "PT")
