# Refrain

En liten mobil-nettapp (PWA) for å lære fransk gjennom sanger du liker.

- Skriv inn tittel og artist, og hent teksten automatisk fra [LRCLIB](https://lrclib.net) – eller lim den inn selv.
- Claude deler den opp og lager oversettelse, flervalg og korte forklaringer for hver linje.
- Les teksten og oversettelsen side om side mens du hører låta i Spotify.
- Gå videre til spørsmål etterpå: én linje om gangen eller et helt vers.
- Sanger og fremgang lagres bare lokalt på telefonen.

## Filer

| Fil | Innhold |
| --- | --- |
| `index.html` | Skallet |
| `style.css` | Utseende (mørk modus, mobil først) |
| `app.js` | All logikk: lagring, kall til Claude, lesevisning, spørsmål |
| `sw.js` | Service worker som gjør at appen åpner uten nett |
| `manifest.webmanifest`, `icons/` | Det som trengs for å legge appen på hjemskjermen |

Ingen byggesteg og ingen avhengigheter. Endre en fil, push, ferdig.

## API-nøkkel

Appen kaller Claude API rett fra nettleseren. Nøkkelen legger du inn under
Innstillinger i appen. Den lagres i `localStorage` på enheten og ligger aldri i
koden eller i dette repoet.

## Kjøre lokalt

```bash
python3 -m http.server 8000
```

Åpne deretter `http://localhost:8000`.

## Legge appen på hjemskjermen (iPhone)

1. Åpne adressen til GitHub Pages-siden i **Safari**.
2. Trykk på Del-knappen og velg **Legg til på Hjem-skjerm**.
3. Åpne appen fra hjemskjermen og legg inn API-nøkkelen under Innstillinger.

Appen på hjemskjermen har sitt eget lager, adskilt fra Safari. Legg derfor inn
nøkkelen og sangene i hjemskjerm-appen.
