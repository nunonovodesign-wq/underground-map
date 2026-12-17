# Underground Map

Atlas de bares, clubes e salas de música underground. Site estático (sem build), mapa MapLibre (modo plano e globo 3D), dados do OpenStreetMap.

## Como funciona

- `index.html`, `css/`, `js/`: o site. Não precisa de instalação.
- `data/venues.json`: base de dados dos espaços. **Começa vazia**: enquanto estiver vazia, o site vai buscar os dados diretamente ao OpenStreetMap quando alguém o abre (demora ~30 s). Depois de correres o passo 3, passa a carregar instantaneamente.
- `scripts/build-data.mjs`: junta todas as fontes e escreve `data/venues.json`.
  - OSM (`scripts/lib/osm.mjs`), Overture Maps (`scripts/fetch_overture.py`), leitura dos sites dos espaços (`scripts/lib/web.mjs`, respeita robots.txt, 1 pedido/s por site, só guarda sinais).
  - `data/curated.json`: curadoria à mão (prevalece sobre tudo). Entradas sem coordenadas são geocodificadas pela morada.
  - Sugestões: Issues com as etiquetas `sugestao` + `aprovada` (formulário em `.github/ISSUE_TEMPLATE`).
- `.github/workflows/update-data.yml`: faz isso automaticamente todos os dias, de graça.

## Publicar (grátis)

1. Cria um repositório no GitHub e carrega esta pasta toda.
2. Em vercel.com, "Add New Project", importa o repositório e dá-lhe o nome do endereço que queres. Não precisa de configurar mais nada (Framework: Other).
3. No GitHub, separador **Actions**, escolhe "Atualizar dados", clica **Run workflow**. Fica com os dados guardados e atualizados todos os dias; o Vercel republica sozinho.

## Alargar a outros países

Em `js/config.js`, acrescenta os códigos em `countries` (ex.: `["PT", "ES", "FR", "DE", "GB"]`) e volta a correr o passo 3.

## Testar no teu computador

```
npx serve .
```

## Notas

- Os géneros e a confiança são estimados por palavras-chave e etiquetas do OSM. Espaços com "confiança baixa" (bares e clubes generalistas) ficam escondidos por omissão.
- Para corrigir ou acrescentar um espaço, edita-o no OpenStreetMap (a ficha tem o botão "Corrigir no OSM"); aparece aqui na atualização seguinte.
- Dados © contribuidores do OpenStreetMap (ODbL). A atribuição já está no site; mantém-na.
- O Vercel grátis (Hobby) é para uso não comercial.
- O mapa de fundo escuro é o CARTO Dark Matter (grátis para uso não comercial, com atribuição). Se falhar, o site usa automaticamente o OpenFreeMap. Podes trocar o estilo em `js/config.js`.
