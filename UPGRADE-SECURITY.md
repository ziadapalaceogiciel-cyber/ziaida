# Mise à jour Ziaida : accès et synchronisation

Cette branche doit d’abord passer en **préproduction**, sur une copie des données autorisée. Ne pas fusionner vers la branche qui déploie le site avant validation des rôles et des tablettes.

## Installer / migrer
1. Faire puis **restaurer sur une instance séparée** une sauvegarde de la base utilisée. Pour MongoDB, prendre une sauvegarde de la base et de la collection d’authentification, pas seulement un export de l’état. Voir DEPLOY.md.
2. Configurer HTTPS. N’exposer que le proxy, pas le port Node. Lorsque l’application est derrière **exactement un proxy de confiance** qui remplace les en-têtes de transfert, configurer `PMS_TRUST_PROXY=1`. Sinon laisser désactivé et utiliser les protections réseau du proxy.
3. Sur une base existante, les comptes restent ; vérifier les identifiants administrateur avant la bascule. Pour une base vide, définir `PMS_ADMIN_NAME` (facultatif) et un `PMS_ADMIN_PASSWORD` unique de 12 à 128 caractères dans l’environnement, puis retirer le secret d’amorçage une fois le compte créé. Configurer les chambres, tarifs, menus et réglages avec le compte administrateur ; l’application ne réimporte pas de données fictives pour remplir une base vide.
4. Créer dans l’environnement un `PMS_TABLET_PAIR_PASSWORD` distinct (12 caractères ou plus) et reconfigurer chaque tablette en saisissant son numéro de chambre. Réserver ce secret à l’équipe. Les demandes tablette sont manuelles dans cette version : le personnel traite la demande avant toute prestation facturée. Supprimer/réinstaller la session tablette après rotation du mot de passe ; le redémarrage invalide les sessions.
5. Retirer l’ancienne `API_KEY` de l’environnement après migration, et révoquer toute ancienne clé qui a pu figurer dans l’historique. La retirer de la branche ne l’efface pas des anciens commits. Changer les comptes historiques qui utilisaient un mot de passe de démonstration. L’ancien export PowerShell ne fonctionne pas sur le serveur à sessions.
6. Après mise à jour, les anciens navigateurs doivent recharger la page et les postes se reconnecter : l’ancienne interface et le nouveau serveur ne partagent pas le protocole de synchronisation. L’application n’enregistre plus le dossier hôtelier dans le stockage permanent du navigateur. Les sessions sont en mémoire côté serveur ; utiliser une instance applicative ou un service de sessions partagé avant de passer à plusieurs instances.

## Contrôles avant production
- Exécuter `npm ci` puis `npm test` depuis `server`.
- Vérifier sur deux postes les scénarios simultanés, et que le panneau de conflit indique une modification non enregistrée, à ressaisir après actualisation.
- Vérifier le parcours réception jusqu’au paiement, le suivi restaurant/spa, les permissions métier de chaque rôle et le mode tablette pour deux chambres.
- Vérifier l’impression réelle, les installeurs Windows/Android et le proxy HTTPS. Tester le retour arrière sur une copie. L’application et ses clients doivent toujours être basculés ensemble.
