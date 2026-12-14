# HOMME TALENTUEUX

Application web responsive d'analyse historique et de préparation de combinaisons.

## Développement local
- Node.js LTS
- Copier `.env.example` vers `.env.local`
- Renseigner `VITE_SUPABASE_URL` et `VITE_SUPABASE_PUBLISHABLE_KEY`
- `npm install` puis `npm run dev`

## Déploiement Render
- Build : `npm install && npm run build`
- Publish directory : `dist`
- Variables : `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`

Ne jamais exposer une clé Supabase `service_role` ou une clé secrète dans le navigateur.

## Sécurité et fiabilité
Les règles des jeux restent non confirmées tant que les formats officiels ne sont pas vérifiés. La génération est donc désactivée par défaut. Le mode d'analyse n'utilise que les résultats dont le statut est `verified`. Les fréquences passées ne prédisent pas les tirages futurs et ne garantissent aucun gain.
