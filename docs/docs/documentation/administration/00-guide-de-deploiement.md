---
sidebar_label: Guide de déploiement (Scaleway)
---

# Guide de déploiement en production

Le guide complet pour mettre Ochocast en production sur Scaleway se trouve dans le dépôt de déploiement
[ochocast-deploy](https://github.com/ochocast/ochocast-deploy), à côté du code qu'il décrit :

**[Lire le guide de déploiement](https://github.com/ochocast/ochocast-deploy/blob/main/docs/deployment-guide.md)** (en anglais)

Il remplace la page [Déployer en production](./deploiement-en-production), qui décrit une
ancienne architecture (Minio, serveur RTMP, serveur WebSocket).

## Ce que contient le guide

Les étapes y sont dans l'ordre où on les suit :

- **Résumé** : les niveaux de priorité (bloquant, fortement recommandé, plus tard) et le chemin minimal
  vers un premier déploiement.
- **Architecture** : un cluster Kubernetes Talos sur Scaleway, les 7 images de l'application, et les
  services Scaleway (PostgreSQL, Object Storage, Queues, VM SFU).
- **Rôles et règles** : qui fait quoi ; personne n'approuve sa propre modification, et une personne,
  jamais un agent IA, exécute les étapes sensibles.
- **Prérequis** : ce qu'il faut fusionner dans le gabarit, et les réglages de l'organisation GitHub et
  du compte Scaleway.
- **Installation** en 10 étapes, puis les **7 preuves** à passer avant d'ouvrir aux utilisateurs.
- **Mises en production** : la production exécute des images épinglées, livrées par une pull request
  relue, et revient en arrière par un revert.
- **Exploitation**, **dépannage**, **migration** de la production actuelle, points ouverts et glossaire.

## Pourquoi dans le dépôt de déploiement

Le guide évolue avec le gabarit : chaque changement passe par une pull request relue dans le même
dépôt, et l'historique Git garde chaque version. Cette page ne fait que pointer vers lui, pour ne pas
avoir deux copies à tenir à jour.
