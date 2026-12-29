# HOMME TALENTUEUX — moteur IA auto-hébergé

Ce service est conçu pour tourner comme un service Docker séparé sur Render. Il n'est pas encore déployé et ne remplace pas le site statique.

## Fonctions préparées

- OCR local français/anglais des images de résultats via Tesseract.
- Extraction candidate des résultats par libellé de tirage et nombre de boules attendu.
- Analyse descriptive des résultats vérifiés : fréquence pondérée par récence, retard descriptif et classement.
- Backtest chronologique comparé à une référence aléatoire simple.
- Aucun numéro extrait d'une image n'est publié comme résultat officiel sans validation.

## Routes

- `GET /healthz` : santé du service.
- `POST /v1/extract` : multipart avec `image` (facultatif), `text`, `expected_draws`, `min_number`, `max_number`.
- `POST /v1/analyze` : historique vérifié, format et nombre de boules souhaité.

Les routes IA nécessitent l'en-tête `X-AI-Engine-Key`.

## Déploiement Render à faire après validation du coût

- Type : Web Service, runtime Docker.
- Root directory : `ai-engine`.
- Variables à ajouter dans Render : `AI_ENGINE_API_KEY` (secret fort).
- Health check path : `/healthz`.
- Le service devra être en ligne avant de renseigner `HOMME_AI_SERVICE_URL` et `HOMME_AI_SERVICE_KEY` dans Supabase.

Le déploiement du nouveau service Render n'a pas été lancé : il peut créer un coût récurrent distinct du site statique.

## Source WhatsApp

Le webhook Meta préparé est la fonction Supabase `whatsapp-results-ingest`. Elle reçoit des messages adressés au numéro WhatsApp Business relié à l'application. Elle ne lit pas directement un canal externe. Le transfert d'un post du canal par un administrateur autorisé vers ce numéro est le chemin d'intégration Business API prévu.
