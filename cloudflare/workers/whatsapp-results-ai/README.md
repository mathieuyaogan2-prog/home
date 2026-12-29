# HOMME TALENTUEUX — Worker IA WhatsApp

Ce Worker lit les images de résultats sans créer un service IA Render facturé 7 USD/mois. Il utilise Workers AI et le stockage privé Supabase.

## Parcours

1. Un administrateur transfère une publication du canal WhatsApp vers le numéro WhatsApp Business relié à Meta.
2. La fonction Supabase whatsapp-results-ingest reçoit le webhook et stocke l'image dans le bucket privé whatsapp-result-media.
3. Seuls les messages classés queued (numéros autorisés via WHATSAPP_ALLOWED_SENDERS) entrent dans le traitement.
4. Toutes les cinq minutes, le Worker lit au plus un message avec Llama Vision.
5. Les nombres candidats et erreurs sont enregistrés dans whatsapp_result_inbox au statut needs_review.
6. Le Worker n'écrit jamais dans official_draw_results. Une personne doit vérifier et approuver chaque résultat.

## Limites gratuites

- Images limitées à 500 Ko par prudence avec la limite de 10 ms CPU de Workers Free.
- Formats acceptés : JPEG, PNG et WebP.
- Workers AI inclut 10 000 Neurons gratuits par jour. Au-delà, les inférences gratuites échouent jusqu'au renouvellement UTC; aucune bascule automatique vers un plan payant.
- Un seul message est traité par exécution Cron.
- La licence Meta du modèle doit être acceptée avant la première extraction.

## Déploiement Cloudflare

Depuis ce dossier, sur un ordinateur avec Node.js, exécuter :

    npx wrangler login
    npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
    npx wrangler secret put WORKER_SHARED_SECRET
    npx wrangler deploy

SUPABASE_SERVICE_ROLE_KEY est la clé serveur service_role de Supabase. WORKER_SHARED_SECRET doit être une valeur aléatoire longue et unique. Ne jamais les inscrire dans le code ni dans le navigateur.

wrangler.jsonc crée la liaison Workers AI, la variable SUPABASE_URL et un déclencheur Cron toutes les cinq minutes.

## Première activation du modèle

Après déploiement, Wrangler affiche le sous-domaine workers.dev. Envoyer une requête POST authentifiée vers :

    https://homme-talentueux-results-ai.<ton-sous-domaine>.workers.dev/admin/accept-model-license

En-tête obligatoire :

    Authorization: Bearer <WORKER_SHARED_SECRET>

Cette première requête envoie la demande agree exigée par la licence du modèle.

## Test manuel

    POST https://homme-talentueux-results-ai.<ton-sous-domaine>.workers.dev/process-now
    Authorization: Bearer <WORKER_SHARED_SECRET>

Le Worker traite au plus un message queued. GET /health sert de contrôle de santé sans secret.

## Secrets à configurer dans Supabase

Dans les secrets de la fonction whatsapp-results-ingest :

- WHATSAPP_APP_SECRET
- WHATSAPP_VERIFY_TOKEN
- WHATSAPP_ACCESS_TOKEN
- WHATSAPP_GRAPH_API_VERSION
- WHATSAPP_ALLOWED_SENDERS : numéro de l'administrateur autorisé tel que reçu par Meta, sans espaces.

Le webhook Meta doit être configuré sur le compte WhatsApp Business. Ce Worker ne lit pas directement un canal WhatsApp public : l'administrateur transfère la publication vers le numéro Business configuré.

## Sécurité

- Les routes de traitement exigent WORKER_SHARED_SECRET.
- Les médias restent dans un bucket privé.
- Les expéditeurs non autorisés ne sont pas mis en file.
- Les sorties IA sont des candidats, jamais des résultats officiels publiés automatiquement.
- La clé service_role ne quitte jamais le serveur.
