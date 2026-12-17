// Configuração do site. Para alargar a outros países, acrescenta o código ISO aqui
// (ex.: "ES", "FR", "DE", "GB") e corre `node scripts/build-data.mjs`.
export const CONFIG = {
  siteName: "UNDERGROUND MAP",
  repo: "nunonovodesign-wq/underground-map", // GitHub: formulário de sugestões
  countries: ["PT"],
  countryNames: { PT: "Portugal", ES: "España", FR: "France", DE: "Deutschland", GB: "United Kingdom" },
  dataUrl: "data/venues.json",
  // Mapa escuro (CARTO Dark Matter: grátis para uso não comercial, com atribuição).
  mapStyle: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
  // Alternativa usada se o estilo acima falhar (OpenFreeMap, sem chave nem limites).
  fallbackStyle: "https://tiles.openfreemap.org/styles/positron",
  center: [-8.0, 39.6],
  zoom: 6,
  overpassEndpoints: [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
  ],
};
