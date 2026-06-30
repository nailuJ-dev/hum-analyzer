# Analyseur de bourdonnement

Outil de diagnostic spectral pour identifier la source d'un bruit basse fréquence
(grésillement, vibration de type transformateur) dans un logement. Capture le micro
en direct ou analyse un enregistrement, classe la source la plus probable et mesure
la structure temporelle du phénomène (cyclage).

**Tout le traitement s'effectue dans le navigateur. Aucun son n'est transmis.**

## Fonctionnalités

- **Spectre** averagé (FFT 32768, moyennage de Welch) avec guides 50/100/150 Hz,
  curseur tactile (toucher = lecture fréquence/niveau), plages 500 / 2000 / 8000 Hz.
- **Waterfall** temporel (fréquence × temps × intensité) sur ~20 s.
- **Niveau dans le temps** sur la session entière, avec bandes des épisodes — pour
  lire la **période de cyclage** (un cycle régulier ~15 min signe un thermostat).
- **Détection automatique des épisodes** (seuil + hystérésis, ligne de base adaptative)
  qui mesure durées et intervalles, et estime le cycle moyen.
- **Diagnostic** en trois familles : secteur (électromagnétique), moteur/compresseur,
  électronique à découpage — le contenu large bande étant le discriminant clé.
- **Détection du peigne harmonique** : calé sur 50 Hz (secteur) vs espacement
  hors-grille (mécanique) vs raie isolée (tonalité).
- **Proéminence tonale** : écart de la raie dominante à son voisinage — la métrique
  d'audibilité tonale utilisée dans les plaintes de bruit.
- **Enregistrement micro** + **export WAV**, et exports **rapport (.txt)**,
  **spectre (.csv)**, **journal (.csv)**.
- **Persistance** locale (journal + réglages) pour une investigation sur plusieurs jours.

## Stack

Vite + TypeScript, sortie statique (aucun serveur, aucune fonction serverless).
Web Audio API : `AnalyserNode` pour le direct, FFT maison + Welch pour les fichiers.
Aucune dépendance d'exécution, aucune requête réseau tierce.

## Développement

```bash
npm install
npm run dev        # http://localhost:5173 — micro OK sur localhost (contexte sécurisé)
npm run verify     # valide DSP, diagnostic, peigne, proéminence, épisodes, WAV (9/9)
npm run build      # type-check (tsc) + bundle dans dist/
npm run preview
```

## Déploiement Vercel

Pousser le dépôt, « New Project » sur Vercel (Vite auto-détecté : build `vite build`,
sortie `dist`). `vercel.json` applique les en-têtes de sécurité. En CLI : `vercel --prod`.

## Sécurité

- **HTTPS** partout (prérequis de `getUserMedia`).
- **`Permissions-Policy: microphone=(self)`** : micro autorisé pour cette origine seule.
- **CSP stricte** : `script-src 'self'`, pas d'`eval`/inline, `frame-ancestors 'none'`.
- HSTS, `nosniff`, `Referrer-Policy: no-referrer`, COOP/CORP same-origin.
- Zéro origine tierce ; le son ne quitte jamais l'appareil.

## Mesure

- Enregistrer en plein épisode, micro au plus près de la paroi qui vibre.
- Sous ~80 Hz les micros de téléphone s'effondrent : fier toi au 100 Hz et au large bande.
- Laisse tourner le direct : la courbe de niveau + la détection auto mesurent le cycle.

## Structure

```
src/
  dsp.ts          FFT, Hann, Welch, SpectrumAverager, encodeWav
  analyze.ts      raies, peigne harmonique, proéminence tonale, diagnostic
  episodes.ts     détecteur d'épisodes + estimation du cycle
  audio.ts        micro, enregistrement PCM, décodage fichier, niveau large bande
  spectrogram.ts  waterfall (ring buffer + colormap)
  render.ts       spectre (curseur, plages) + courbe de niveau
  store.ts        persistance localStorage (réglages + journal)
  exporters.ts    rapport / CSV / WAV
  main.ts         contrôleur UI + boucle live
scripts/verify.mjs  validation hors-ligne (node, sans dépendances)
```

## Pistes

- Icônes PNG 192/512 pour l'invite d'installation PWA (manifeste déjà prêt).
- Service worker pour le hors-ligne complet.
- FFT fichier dans un Web Worker si l'analyse de gros fichiers jank.
