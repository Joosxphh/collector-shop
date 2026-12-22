# ADR 0016 : Mise à jour des images par pull request, promotion par fusion de develop dans main

- Statut : acceptée (COL-26)
- Date : 2026-12-22
- Complète : [ADR 0008, GitOps avec Argo CD et GHCR](0008-gitops-argocd-ghcr.md) et [ADR 0011, flux Git](0011-flux-git.md)

## Contexte

Argo CD déploie le chart `infra/helm/collector` dans deux environnements : staging suit `develop`, production suit `main`. Chaque push sur `develop` ou `main` publie les images sur GHCR, étiquetées `sha-<SHA court>` (immuable) et par branche (mobile). Le chart n'accepte qu'une étiquette `sha-` en staging et en production.

Il reste à décider comment l'étiquette d'une nouvelle image arrive jusqu'à Argo CD. Contraintes :

- `develop` et `main` sont protégées : six vérifications obligatoires, aucun contournement, administrateurs compris. La CI ne peut donc pas y pousser de commit.
- L'ADR 0008 fait de Git la source de vérité : un retour arrière doit se faire par `git revert`.
- Production ne doit recevoir que ce qui a été validé en staging.

## Décision

- **L'étiquette déployée est écrite dans Git**, dans `infra/helm/collector/values-image.yaml`. Les deux Applications Argo CD lisent ce fichier sur leur branche.
- **Staging.** Après chaque publication sur `develop`, le job `staging-pr` de `.github/workflows/images.yml` ouvre une pull request vers `develop`. Elle remplace l'étiquette par `sha-<SHA court>` du commit publié et ferme les pull requests de déploiement plus anciennes. Elle passe par les mêmes vérifications que le code, puis est fusionnée : automatiquement si le dépôt autorise la fusion automatique, à la main sinon. Argo CD déploie alors staging.
- **Production.** Pas de mécanisme dédié : à la fusion de `develop` dans `main`, `values-image.yaml` arrive sur `main` avec l'étiquette validée en staging. Production déploie donc exactement les mêmes images, sans reconstruction.
- **Jeton.** La pull request est ouverte avec le secret `DEPLOY_PR_TOKEN` : un jeton d'accès fin, limité au dépôt, avec `contents` et `pull-requests` en écriture (une GitHub App ferait de même). Sans ce secret, le job l'indique et s'arrête, sans échec.
- **Pas de boucle.** La fusion d'une pull request de déploiement ne modifie que `values-image.yaml`, exclu du déclenchement de `images.yml` par `paths-ignore` : aucune image n'est reconstruite.
- **Ce qui reste hors de Git.** L'Application porte ce que Git ne peut pas connaître : l'adresse publique du répartiteur de charge, qui change à chaque recréation faute de nom de domaine (émetteur des jetons, `APP_URL`), et le namespace. `infra/aws/up.sh` les écrit à partir du modèle versionné `infra/argocd/application.yaml`.

## Alternatives écartées

- **Argo CD Image Updater, sans commit Git** (réécriture des paramètres de l'Application). La version déployée ne serait plus dans Git : pas de revue, pas de `git revert`, perdue si l'Application est recréée. Image Updater ne sait pas non plus relier une étiquette `sha-` à sa branche : il faudrait suivre le condensé des étiquettes mobiles `develop` et `main`. Production déploierait alors l'image reconstruite sur `main`, et non celle validée en staging. Enfin, c'est un composant de plus à installer et à tenir à jour.
- **Argo CD Image Updater, avec commit Git** : refusé par la protection des branches. Une branche intermédiaire ramènerait à la solution retenue, en plus compliqué.
- **Commit direct par la CI sur `develop`** : impossible sans désactiver la protection, y compris pour les administrateurs.
- **Étiquette mobile `develop` et `imagePullPolicy: Always`** : rien ne change dans Git ni dans l'Application, donc Argo CD ne voit aucune différence et ne redéploie pas. La version en service serait inconnue, et le chart refuse déjà ces étiquettes.
- **Pull request ouverte avec `GITHUB_TOKEN`** : les événements produits par ce jeton ne déclenchent pas d'autre workflow. Les vérifications obligatoires ne tourneraient jamais et la pull request resterait bloquée. Le dépôt n'autorise pas non plus GitHub Actions à créer des pull requests.

## Conséquences

- La version de chaque environnement se lit dans Git (`git log -- infra/helm/collector/values-image.yaml`), et un retour arrière est un `git revert` d'une pull request de déploiement.
- Chaque fusion sur `develop` est suivie d'une pull request de déploiement et d'une seconde exécution de la CI. Sans fusion automatique, il faut la fusionner à la main.
- Le secret `DEPLOY_PR_TOKEN` est à créer et à renouveler à son expiration. Le jeton est celui d'un utilisateur : une GitHub App le remplacerait sans dépendre d'un compte.
- Images reconstruites sur `main` : publiées, mais pas déployées. Production utilise celles de `develop`.
- En production, une correction urgente passe aussi par `develop`, puis par la fusion dans `main`.
